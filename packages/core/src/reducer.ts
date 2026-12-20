import { CONFIG, INVITE_TTL_MS, SPEED_PRESETS, clampTimers } from "./config";
import { checkName, cleanText, containsBlocked } from "./moderation";
import { RACE, racePoints, raceItem } from "./race";
import { racePool } from "./race-pool";
import { mulberry32, shuffle } from "./random";
import { evaluateGuess, fitsInitials, phraseKey, stripDiacritics, wordTokens } from "./text";

const FAKE_MAX_WORDS = 5;
import type {
  Action,
  FakeOption,
  GameEvent,
  InviteTarget,
  Item,
  Player,
  RaceRun,
  ReduceError,
  ReduceResult,
  Room,
  RoundState,
  RoundType,
} from "./types";

export function initialRoom(code = ""): Room {
  return {
    code,
    created: false,
    hostId: null,
    settings: {
      mode: "classic",
      raceMs: RACE.DEFAULT_MS,
      packs: ["idioms", "movies"],
      rounds: CONFIG.DEFAULT_ROUNDS,
      crack: true,
      fake: true,
      family: false,
      speed: "normal",
      timers: { ...SPEED_PRESETS.normal },
    },
    packNames: {},
    players: {},
    order: [],
    phase: "lobby",
    deadline: null,
    round: null,
    plan: [],
    pool: [],
    seed: 1,
    prevScores: {},
    gamesPlayed: 0,
    banned: [],
    bannedAccounts: [],
    ownerId: null,
    ownerAccountId: null,
    invites: [],
    paused: null,
    race: null,
  };
}

export type RoundTypes = { crack: boolean; fake: boolean };

/** Phases the host can run without a timer. */
const HOST_PACED = ["play", "write", "vote"];

/** Deadline for a host-paceable phase, or null when the room plays without timers. */
function timed(s: Room, from: number, ms: number, scale: number): number | null {
  return s.settings.speed === "untimed" ? null : from + scaled(ms, scale);
}

/** A room timer's length under the test time scale (see reduce's `timeScale`; 1 in production). */
const scaled = (ms: number, scale: number) => Math.round(ms / scale);

function phaseMs(s: Room): number {
  const t = s.settings.timers;
  return s.phase === "play" ? t.stageMs : s.phase === "write" ? t.writeMs : t.voteMs;
}

const emptyStats = (): Player["stats"] => ({ solves: 0, firstSolves: 0, fooled: 0, foundReal: 0, fastest: null });

function fail(state: Room, to: string, code: ReduceError["code"], message: string): ReduceResult {
  return { state, events: [], error: { to, code, message } };
}

export function connectedIds(s: Room): string[] {
  return s.order.filter((id) => s.players[id]?.connected);
}

function ensureHost(s: Room) {
  if (s.hostId && s.players[s.hostId]?.connected) return;
  const next = connectedIds(s)[0];
  if (next) s.hostId = next;
  else if (!s.hostId || !s.players[s.hostId]) s.hostId = null;
}

function removePlayer(s: Room, id: string) {
  delete s.players[id];
  s.order = s.order.filter((p) => p !== id);
  if (s.hostId === id) s.hostId = null;
}

/** The seat held by this account, if any. */
function seatOf(s: Room, accountId: string): Player | undefined {
  return s.order.map((id) => s.players[id]!).find((p) => p.accountId === accountId);
}

const inviteOpen = (i: Room["invites"][number], now: number) => i.status === "open" && now - i.at <= INVITE_TTL_MS;

/**
 * Record invites, skipping friends already seated or holding an open invite. Seats plus open invites
 * never pass MAX_PLAYERS. Returns how many were added.
 */
function addInvites(s: Room, inviterAccountId: string, list: InviteTarget[], now: number): number {
  let added = 0;
  for (const t of list) {
    if (s.order.length + s.invites.filter((i) => inviteOpen(i, now)).length >= CONFIG.MAX_PLAYERS) break;
    if (seatOf(s, t.accountId) || s.invites.some((i) => i.accountId === t.accountId && inviteOpen(i, now))) continue;
    // A re-invite replaces the friend's expired or answered one.
    s.invites = s.invites.filter((i) => i.accountId !== t.accountId);
    s.invites.push({
      id: t.id,
      accountId: t.accountId,
      friendId: t.friendId,
      name: t.name,
      avatar: t.avatar,
      at: now,
      status: "open",
      inviterAccountId,
      notified: t.notified === true,
    });
    added++;
  }
  return added;
}

/** Players who can act in the current round. */
function eligible(s: Room): string[] {
  return connectedIds(s);
}

/** Decide the round types: alternate through the enabled types (Crack → Fake). */
export function buildPlan(rounds: number, types: RoundTypes): RoundType[] {
  const cycle: RoundType[] = (["crack", "fake"] as const).filter((t) => types[t]);
  if (cycle.length === 0) cycle.push("crack");
  return Array.from({ length: rounds }, (_, i) => cycle[i % cycle.length]!);
}

const typesOf = (s: Room): RoundTypes => ({ crack: s.settings.crack, fake: s.settings.fake });

/** Drop Crack/Fake rounds the remaining puzzle pool can't cover. */
function fitToPool(plan: RoundType[], poolSize: number): RoundType[] {
  let used = 0;
  return plan.filter(() => used++ < poolSize);
}

/** Recompute the rounds still to come after settings change mid-game. Played rounds stay as they were. */
function replan(s: Room) {
  if (s.phase === "lobby" || s.phase === "final") return;
  const started = s.round ? s.round.index + 1 : 0;
  const total = Math.max(started, s.settings.rounds);
  s.settings.rounds = Math.max(s.settings.rounds, started);
  const tail = fitToPool(buildPlan(total - started, typesOf(s)), s.pool.length);
  s.plan = [...s.plan.slice(0, started), ...tail];
}

function beginRounds(s: Room, now: number, scale: number) {
  s.plan = fitToPool(buildPlan(s.settings.rounds, typesOf(s)), s.pool.length);
  s.round = null;
  startRound(s, now, scale);
}

function startRound(s: Room, now: number, scale: number) {
  const index = s.round ? s.round.index + 1 : 0;
  const type = s.plan[index];
  if (!type) return toFinal(s);
  let item = null;
  if (type === "fake") {
    // Fakes are typed on a phone against the clock: prefer phrases of 5 words or fewer.
    const short = s.pool.findIndex((i) => wordTokens(i.text).length <= FAKE_MAX_WORDS);
    item = (short >= 0 ? s.pool.splice(short, 1)[0] : s.pool.shift()) ?? null;
  } else {
    item = s.pool.shift() ?? null;
  }
  if (!item) return toFinal(s);
  s.round = {
    index,
    type,
    item,
    startedAt: now + scaled(CONFIG.INTRO_MS, scale),
    stage: 0,
    multiplier: index === s.plan.length - 1 ? CONFIG.FINAL_MULTIPLIER : 1,
    locked: {},
    solves: {},
    fakes: {},
    options: null,
    votes: {},
    awarded: null,
    skipped: false,
  };
  s.phase = "intro";
  s.deadline = now + scaled(CONFIG.INTRO_MS, scale);
}

/** Same casing and punctuation for every Fake option, so the real one can't be spotted by its formatting. */
export function optionDisplay(text: string): string {
  return stripDiacritics(text)
    .replace(/[^A-Za-z0-9' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/** The fake is the answer itself (or one of its accepted spellings). Near-misses are fair game. */
function isRealAnswer(item: Room["pool"][number], text: string): boolean {
  const key = phraseKey(text);
  return [item.text, ...item.aliases].some((t) => phraseKey(t) === key);
}

function toVote(s: Room, now: number, scale: number) {
  const r = s.round!;
  const merged = new Map<string, FakeOption>();
  for (const id of s.order) {
    const text = r.fakes[id];
    if (!text) continue;
    // Backstop: the real answer is turned away on submit, but never let it become a second "real" option.
    if (isRealAnswer(r.item, text)) continue;
    const key = phraseKey(text);
    const existing = merged.get(key);
    if (existing) existing.authors.push(id);
    else merged.set(key, { id: "", text: optionDisplay(text), authors: [id], real: false, hidden: false });
  }
  if (merged.size === 0) return toReveal(s, now, scale);
  const all = shuffle([...merged.values(), { id: "", text: optionDisplay(r.item.text), authors: [], real: true, hidden: false }], mulberry32(s.seed + r.index * 7919));
  r.options = all.map((o, i) => ({ ...o, id: `o${i}` }));
  s.phase = "vote";
  s.deadline = timed(s, now, s.settings.timers.voteMs, scale);
}

function toReveal(s: Room, now: number, scale: number) {
  const r = s.round!;
  s.prevScores = Object.fromEntries(s.order.map((id) => [id, s.players[id]!.score]));
  const awarded: Record<string, number> = Object.fromEntries(s.order.map((id) => [id, 0]));
  const m = r.multiplier;

  if (!r.skipped && r.type === "crack") {
    for (const id of s.order) {
      const solve = r.solves[id];
      awarded[id] = solve ? solve.points : (r.locked[id]?.length ?? 0) * CONFIG.LOCKED_WORD_POINTS * m;
    }
  }

  if (!r.skipped && r.type === "fake" && r.options) {
    for (const [voter, optionId] of Object.entries(r.votes)) {
      const option = r.options.find((o) => o.id === optionId);
      if (!option || !s.players[voter]) continue;
      if (option.real) {
        awarded[voter] = (awarded[voter] ?? 0) + CONFIG.FOUND_REAL_POINTS * m;
        s.players[voter]!.stats.foundReal++;
      } else {
        for (const author of option.authors) {
          if (author === voter || !s.players[author]) continue;
          awarded[author] = (awarded[author] ?? 0) + CONFIG.FOOLED_POINTS * m;
          s.players[author]!.stats.fooled++;
        }
      }
    }
  }

  for (const id of s.order) s.players[id]!.score += awarded[id] ?? 0;
  r.awarded = awarded;
  s.phase = "reveal";
  s.deadline = now + scaled(r.type === "fake" && !r.skipped ? CONFIG.FAKE_REVEAL_MS : CONFIG.REVEAL_MS, scale);
}

function toFinal(s: Room) {
  if (s.race) for (const [id, run] of Object.entries(s.race.runs)) if (s.players[id]) s.players[id]!.score = run.points;
  s.phase = "final";
  s.deadline = null;
  s.gamesPlayed++;
}

/** End the current phase early once everyone who can act has acted. */
function checkEarlyEnd(s: Room, now: number, scale: number) {
  const r = s.round;
  if (!r) return;
  const ids = eligible(s);
  if (ids.length === 0) return;
  if (s.phase === "play" && ids.every((id) => r.solves[id])) toReveal(s, now, scale);
  else if (s.phase === "write" && connectedIds(s).every((id) => r.fakes[id])) toVote(s, now, scale);
  else if (s.phase === "vote" && r.options) {
    const voters = connectedIds(s).filter((id) => r.options!.some((o) => !o.hidden && !o.authors.includes(id)));
    if (voters.length > 0 && voters.every((id) => r.votes[id])) toReveal(s, now, scale);
  }
}

/** Advance timed phases while their deadline has passed. */
function advance(s: Room, now: number, scale: number, look: PuzzleLookup) {
  let guard = 0;
  while (s.deadline !== null && now >= s.deadline && guard++ < 100) {
    const at = s.deadline;
    switch (s.phase) {
      case "intro":
        if (s.race) {
          s.phase = "race";
          s.race.endsAt = at + scaled(s.settings.raceMs, scale);
          // Late joiners get no run: they sit this race out.
          for (const id of connectedIds(s)) s.race.runs[id] = newRun(s, 0, look);
          s.deadline = raceDeadline(s.race, scale);
        } else if (s.round!.type === "fake") {
          // Writing fakes is never timed: it ends when everyone has written one (or the host moves on).
          s.phase = "write";
          s.round!.startedAt = at;
          s.deadline = null;
        } else {
          s.phase = "play";
          s.round!.startedAt = at;
          s.round!.stage = 0;
          s.deadline = timed(s, at, s.settings.timers.stageMs, scale);
        }
        break;
      case "play":
        if (s.round!.stage < CONFIG.STAGES - 1) {
          s.round!.stage++;
          s.deadline = timed(s, at, s.settings.timers.stageMs, scale);
        } else toReveal(s, at, scale);
        break;
      case "write":
        toVote(s, at, scale);
        break;
      case "race":
        toFinal(s);
        break;
      case "vote":
        toReveal(s, at, scale);
        break;
      case "reveal":
        if (s.round!.index >= s.plan.length - 1) toFinal(s);
        else {
          s.phase = "scoreboard";
          s.deadline = at + scaled(CONFIG.SCOREBOARD_MS, scale);
        }
        break;
      case "scoreboard":
        startRound(s, at, scale);
        break;
      default:
        s.deadline = null;
    }
  }
}

/** The alarm fires after the grace period, so late guesses still land (view shows endsAt). */
const raceDeadline = (r: NonNullable<Room["race"]>, scale: number) => r.endsAt + scaled(RACE.GRACE_MS, scale);

/** A puzzle by id (reduce's `puzzle` option; by default the race's own `items`). */
export type PuzzleLookup = (id: string) => Item | undefined;

/**
 * A run at puzzle `idx` of the race's frozen pool, or at the next one that still exists (a puzzle deleted mid-race
 * is skipped). The run keeps the puzzle whole, so an edit can't change it mid-play.
 */
function newRun(s: Room, idx: number, look: PuzzleLookup, last: RaceRun["last"] = null): RaceRun {
  const { pool, seed } = s.race!;
  for (let at = idx; at < idx + pool.length; at++) {
    const item = look(raceItem(pool, seed, at));
    if (!item) continue;
    const { text, hint, pack, aliases } = item;
    return { idx: at, stage: 0, locked: [], solved: 0, points: 0, guesses: 0, last, item: { text, hint, pack, aliases } };
  }
  throw new Error("None of this race's puzzles exists any more.");
}

function pauseGame(s: Room, now: number, auto: boolean) {
  s.paused = { since: now, remaining: s.deadline === null ? null : Math.max(0, s.deadline - now), auto };
  s.deadline = null;
}

function resumeGame(s: Room, now: number, scale: number) {
  const p = s.paused;
  if (!p) return;
  s.paused = null;
  // The timer setting may have changed while paused: the current setting wins.
  const pacedPhase = HOST_PACED.includes(s.phase) && s.phase !== "write";
  if (pacedPhase && s.settings.speed === "untimed") s.deadline = null;
  else if (p.remaining !== null) s.deadline = now + Math.max(1_000, p.remaining);
  else if (pacedPhase) s.deadline = now + scaled(phaseMs(s), scale);
  // Keep "solve speed" fair: the pause doesn't count as thinking time.
  if (s.round) s.round.startedAt += now - p.since;
  // Race: the total clock stops while paused.
  if (s.race) {
    s.race.endsAt += now - p.since;
    if (s.phase === "race") s.deadline = raceDeadline(s.race, scale);
  }
}

function resetForLobby(s: Room) {
  for (const id of [...s.order]) {
    const p = s.players[id]!;
    if (!p.connected) removePlayer(s, id);
    else {
      p.score = 0;
      p.stats = emptyStats();
    }
  }
  s.phase = "lobby";
  s.round = null;
  s.plan = [];
  s.pool = [];
  s.deadline = null;
  s.paused = null;
  s.race = null;
  s.prevScores = {};
  ensureHost(s);
}

/**
 * `timeScale` (tests only, from the Worker's TEST_TIME_SCALE; never from a client) divides every room timer:
 * intro, hint stages, writing/voting, reveal, scoreboard and the race clock. Settings keep their real lengths.
 */
export function reduce(prev: Room, action: Action, now: number, opts: { timeScale?: number; puzzle?: PuzzleLookup } = {}): ReduceResult {
  const scale = opts.timeScale !== undefined && Number.isFinite(opts.timeScale) && opts.timeScale >= 1 ? opts.timeScale : 1;
  const s = structuredClone(prev);
  const look: PuzzleLookup = opts.puzzle ?? ((id) => s.race?.items?.find((i) => i.id === id));
  const events: GameEvent[] = [];
  const done = (): ReduceResult => ({ state: s, events });

  switch (action.type) {
    case "create": {
      if (s.created) return { state: prev, events };
      const fresh = initialRoom(action.code);
      fresh.created = true;
      fresh.ownerAccountId = action.ownerAccountId ?? null;
      // "Start room": friends are invited before the creator has a seat, so no seat check here.
      if (action.invites) addInvites(fresh, fresh.ownerAccountId ?? "", action.invites, now);
      return { state: fresh, events };
    }

    case "join": {
      if (!s.created) return fail(prev, action.playerId, "ROOM_NOT_FOUND", "That room doesn't exist.");
      const accountId = action.account?.accountId ?? null;
      if (s.banned.includes(action.token) || (accountId && s.bannedAccounts.includes(accountId)))
        return fail(prev, action.playerId, "BANNED", "The host removed you from this room.");
      const name = checkName(action.name);
      if (!name.ok) return fail(prev, action.playerId, "BAD_NAME", name.message);
      const friendId = action.account?.friendId ?? null;
      // One seat per account: a second device takes over the seat (the Room closes the older socket).
      const account = accountId ? seatOf(s, accountId) : undefined;
      const existing = account ?? s.players[action.playerId];
      if (existing) {
        if (!account && existing.token !== action.token) return fail(prev, action.playerId, "UNKNOWN_PLAYER", "Session mismatch. Reload to rejoin.");
        existing.token = action.token;
        if (accountId) {
          existing.accountId = accountId;
          existing.friendId = friendId;
        }
        existing.connected = true;
        existing.name = name.text;
        existing.avatar = action.avatar;
      } else {
        if (s.order.length >= CONFIG.MAX_PLAYERS) return fail(prev, action.playerId, "ROOM_FULL", "This room is full.");
        s.players[action.playerId] = {
          id: action.playerId,
          token: action.token,
          name: name.text,
          avatar: action.avatar,
          accountId,
          friendId,
          score: 0,
          connected: true,
          joinedAt: now,
          guessTimes: [],
          lastReact: 0,
          stats: emptyStats(),
        };
        s.order.push(action.playerId);
        // A room created for an account waits for that account's seat to own it.
        if (!s.ownerAccountId) s.ownerId ??= action.playerId;
      }
      const seat = existing?.id ?? action.playerId;
      if (accountId && accountId === s.ownerAccountId) s.ownerId = seat;
      if (s.phase === "lobby" && seat === s.ownerId) s.hostId = seat;
      ensureHost(s);
      if (s.paused?.auto) resumeGame(s, now, scale);
      return done();
    }

    case "leave": {
      const p = s.players[action.playerId];
      if (!p) return { state: prev, events };
      p.connected = false;
      ensureHost(s);
      // Everyone gone (closed laptops, dinner): freeze the game instead of letting timers run out.
      // Not in Race: one shared clock, and reconnecting players just carry on.
      if (connectedIds(s).length === 0 && s.deadline !== null && !s.paused && !s.race) pauseGame(s, now, true);
      else checkEarlyEnd(s, now, scale);
      return done();
    }

    case "settings": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can change settings.");
      if (s.phase === "final") return fail(prev, action.playerId, "BAD_PHASE", "The game is over. Play again to change settings.");
      if (s.race) return fail(prev, action.playerId, "BAD_PHASE", "Settings are locked during a race.");
      if (s.phase === "lobby" && action.mode) s.settings.mode = action.mode;
      if (action.raceMs !== undefined && RACE.DURATIONS.includes(action.raceMs))
        s.settings.raceMs = action.raceMs;
      const inGame = s.phase !== "lobby";
      if (action.packs && action.packs.length > 0) {
        if (inGame && !action.pool) return fail(prev, action.playerId, "BAD_MESSAGE", "Packs couldn't be loaded.");
        s.settings.packs = [...new Set(action.packs)].slice(0, CONFIG.MAX_PACKS);
        if (inGame && action.pool) s.pool = [...action.pool];
      }
      if (action.packNames) s.packNames = { ...s.packNames, ...action.packNames };
      if (action.rounds !== undefined && Number.isInteger(action.rounds))
        s.settings.rounds = Math.min(CONFIG.ROUNDS_MAX, Math.max(CONFIG.ROUNDS_MIN, action.rounds));
      const types = {
        crack: action.crack ?? s.settings.crack,
        fake: action.fake ?? s.settings.fake,
      };
      if (!types.crack && !types.fake) return fail(prev, action.playerId, "BAD_MESSAGE", "Keep at least one round type.");
      Object.assign(s.settings, types);
      if (action.family !== undefined) s.settings.family = action.family;
      const wasUntimed = s.settings.speed === "untimed";
      if (action.speed === "untimed") s.settings.speed = "untimed";
      else if (action.speed && action.speed !== "custom") {
        s.settings.speed = action.speed;
        s.settings.timers = { ...SPEED_PRESETS[action.speed] };
      }
      if (action.timers) {
        s.settings.speed = "custom";
        s.settings.timers = clampTimers(action.timers, s.settings.timers);
      }
      if (s.settings.family) s.pool = s.pool.filter((i) => !containsBlocked(i.text));
      // Switching timers on or off takes effect in the current phase too.
      const nowUntimed = s.settings.speed === "untimed";
      if (inGame && !s.paused && HOST_PACED.includes(s.phase) && s.phase !== "write" && wasUntimed !== nowUntimed) {
        s.deadline = nowUntimed ? null : now + scaled(phaseMs(s), scale);
      }
      if (inGame) replan(s);
      return done();
    }

    case "pause": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can pause.");
      if (s.paused || s.deadline === null) return { state: prev, events };
      pauseGame(s, now, false);
      return done();
    }

    case "resume": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can resume.");
      if (!s.paused) return { state: prev, events };
      resumeGame(s, now, scale);
      return done();
    }

    case "next": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can skip ahead.");
      if (s.race && s.phase !== "final") return fail(prev, action.playerId, "BAD_PHASE", "A race runs on one clock.");
      if (s.paused || !["intro", "play", "write", "vote", "reveal", "scoreboard"].includes(s.phase)) return { state: prev, events };
      s.deadline = now;
      advance(s, now, scale, look);
      return done();
    }

    case "end": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can end the game.");
      if (s.phase === "lobby" || s.phase === "final") return { state: prev, events };
      s.paused = null;
      toFinal(s);
      return done();
    }

    case "host": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can hand over hosting.");
      const target = s.players[action.target];
      if (!target || !target.connected || target.id === action.playerId) return { state: prev, events };
      s.hostId = target.id;
      s.ownerId = target.id;
      s.ownerAccountId = target.accountId ?? null;
      return done();
    }

    case "start": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can start.");
      if (s.phase !== "lobby") return fail(prev, action.playerId, "BAD_PHASE", "Game already started.");
      if (connectedIds(s).length < CONFIG.MIN_PLAYERS)
        return fail(prev, action.playerId, "NOT_ENOUGH_PLAYERS", `Need at least ${CONFIG.MIN_PLAYERS} players.`);
      const race = s.settings.mode === "race";
      // `items`: a sample of the packs' puzzles; a race freezes their ids as its pool and keeps them whole.
      const pool = race ? racePool(action.items, s.settings.family) : [];
      if (race ? pool.length === 0 : action.items.length === 0)
        return fail(prev, action.playerId, "NO_ITEMS", "No puzzles in the selected packs.");
      for (const id of [...s.order]) {
        const p = s.players[id]!;
        if (!p.connected) {
          removePlayer(s, id);
          continue;
        }
        p.score = 0;
        p.stats = emptyStats();
      }
      s.seed = action.seed >>> 0;
      if (action.packNames) s.packNames = { ...s.packNames, ...action.packNames };
      s.pool = s.settings.family ? action.items.filter((i) => !containsBlocked(i.text)) : [...action.items];
      s.prevScores = {};
      s.round = null;
      s.paused = null;
      s.race = null;
      if (race) {
        s.pool = [];
        s.plan = [];
        const ids = new Set(pool);
        const items = action.items.filter((i) => ids.has(i.id));
        s.race = { packs: [...s.settings.packs], seed: s.seed, endsAt: now + scaled(CONFIG.INTRO_MS + s.settings.raceMs, scale), runs: {}, pool, items };
        s.phase = "intro";
        s.deadline = now + scaled(CONFIG.INTRO_MS, scale);
      } else beginRounds(s, now, scale);
      return done();
    }

    case "guess": {
      const p = s.players[action.playerId];
      if (!p) return fail(prev, action.playerId, "UNKNOWN_PLAYER", "Join the room first.");
      const r: RoundState | null = s.round;
      if (s.paused) return fail(prev, p.id, "BAD_PHASE", "The game is paused.");
      if (s.phase !== "play" || !r || r.solves[p.id]) return { state: prev, events };
      p.guessTimes = p.guessTimes.filter((t) => now - t < CONFIG.GUESS_WINDOW_MS);
      if (p.guessTimes.length >= CONFIG.GUESS_LIMIT) return fail(prev, p.id, "RATE_LIMITED", "Slow down: 3 guesses per 5 seconds.");
      p.guessTimes.push(now);

      const result = evaluateGuess(r.item.text, r.item.aliases, cleanText(action.text), r.locked[p.id] ?? []);
      r.locked[p.id] = [...(r.locked[p.id] ?? []), ...result.newlyLocked];
      let points = 0;
      if (result.solved) {
        const order = Object.keys(r.solves).length;
        const first = order === 0;
        points = ((CONFIG.STAGE_POINTS[r.stage] ?? 100) + (first ? CONFIG.FIRST_BONUS : 0)) * r.multiplier;
        r.solves[p.id] = { stage: r.stage, order, points, at: now };
        p.stats.solves++;
        if (first) p.stats.firstSolves++;
        const took = now - r.startedAt;
        p.stats.fastest = p.stats.fastest === null ? took : Math.min(p.stats.fastest, took);
        events.push({ type: "solve", playerId: p.id, stage: r.stage, first });
      }
      events.push({ type: "guess-result", to: p.id, newlyLocked: result.newlyLocked.length, solved: result.solved, points });
      checkEarlyEnd(s, now, scale);
      return done();
    }

    case "fake": {
      const p = s.players[action.playerId];
      if (!p) return fail(prev, action.playerId, "UNKNOWN_PLAYER", "Join the room first.");
      const r = s.round;
      if (s.paused) return fail(prev, p.id, "BAD_PHASE", "The game is paused.");
      if (s.phase !== "write" || !r) return fail(prev, p.id, "BAD_PHASE", "Writing time is over.");
      p.guessTimes = p.guessTimes.filter((t) => now - t < CONFIG.GUESS_WINDOW_MS);
      if (p.guessTimes.length >= CONFIG.GUESS_LIMIT) return fail(prev, p.id, "RATE_LIMITED", "Slow down: 3 tries per 5 seconds.");
      p.guessTimes.push(now);
      const text = cleanText(action.text).slice(0, CONFIG.GUESS_MAX);
      if (!fitsInitials(r.item.text, text)) return fail(prev, p.id, "BAD_TEXT", "Your fake must match the initials, one word per letter.");
      if (s.settings.family && containsBlocked(text)) return fail(prev, p.id, "BAD_TEXT", "Family mode is on. Try different words.");
      if (isRealAnswer(r.item, text)) return fail(prev, p.id, "REAL_ANSWER", "That's the real answer! Write a fake.");
      r.fakes[p.id] = text;
      events.push({ type: "accepted", to: p.id, what: "fake" });
      checkEarlyEnd(s, now, scale);
      return done();
    }

    case "vote": {
      const p = s.players[action.playerId];
      if (!p) return fail(prev, action.playerId, "UNKNOWN_PLAYER", "Join the room first.");
      const r = s.round;
      if (s.paused) return fail(prev, p.id, "BAD_PHASE", "The game is paused.");
      if (s.phase !== "vote" || !r?.options) return fail(prev, p.id, "BAD_PHASE", "Voting is over.");
      const option = r.options.find((o) => o.id === action.option);
      if (!option) return fail(prev, p.id, "BAD_MESSAGE", "Unknown answer.");
      if (option.hidden) return fail(prev, p.id, "BAD_MESSAGE", "That answer was hidden by the host.");
      if (option.authors.includes(p.id)) return fail(prev, p.id, "BAD_MESSAGE", "You can't vote for your own fake.");
      r.votes[p.id] = option.id;
      events.push({ type: "accepted", to: p.id, what: "vote" });
      checkEarlyEnd(s, now, scale);
      return done();
    }

    case "race": {
      const p = s.players[action.playerId];
      if (!p) return fail(prev, action.playerId, "UNKNOWN_PLAYER", "Join the room first.");
      const race = s.race;
      if (s.phase !== "race" || !race) return fail(prev, p.id, "BAD_PHASE", "No race is running.");
      if (s.paused) return fail(prev, p.id, "BAD_PHASE", "The game is paused.");
      const run = race.runs[p.id];
      if (!run) return fail(prev, p.id, "BAD_PHASE", "You're sitting this race out. You'll play the next one.");
      if (now > raceDeadline(race, scale)) return fail(prev, p.id, "BAD_PHASE", "Time's up!");
      // A double tap or a stale tab: nothing to do.
      if (action.index !== run.idx) return { state: prev, events };
      const guess = action.skip || action.reveal ? "" : cleanText(action.guess ?? "");
      if (!action.skip && !action.reveal && !guess) return fail(prev, p.id, "BAD_MESSAGE", "Type a guess.");
      if (guess) {
        p.guessTimes = p.guessTimes.filter((t) => now - t < CONFIG.GUESS_WINDOW_MS);
        if (p.guessTimes.length >= CONFIG.GUESS_LIMIT) return fail(prev, p.id, "RATE_LIMITED", "Slow down: 3 guesses per 5 seconds.");
        p.guessTimes.push(now);
        run.guesses++;
      }
      const item = run.item;
      const result = guess ? evaluateGuess(item.text, item.aliases ?? [], guess, run.locked) : { newlyLocked: [], solved: false };
      let ended: RaceRun["last"] = null;
      if (result.solved) {
        const points = racePoints(run.stage);
        run.solved++;
        run.points += points;
        ended = { answer: item.text, solved: true, points };
        events.push({ type: "solve", playerId: p.id, stage: run.stage, first: false });
      } else if (action.skip || run.stage >= CONFIG.STAGES - 1) {
        ended = { answer: item.text, solved: false, points: 0 };
      }
      if (ended) {
        race.runs[p.id] = { ...newRun(s, run.idx + 1, look, ended), solved: run.solved, points: run.points, guesses: run.guesses };
      } else {
        // As in Solo: a wrong guess also shows the next stage.
        run.stage++;
        run.locked = [...run.locked, ...result.newlyLocked];
      }
      if (guess) events.push({ type: "guess-result", to: p.id, newlyLocked: result.newlyLocked.length, solved: result.solved, points: ended?.points ?? 0 });
      return done();
    }

    case "invite": {
      const inviter = s.order.map((id) => s.players[id]!).find((p) => p.token === action.inviterToken);
      if (!inviter) return fail(prev, "", "UNKNOWN_PLAYER", "Join the room first.");
      // A seat taken as a guest has no account; the Worker's verified one lets "X is in" reach the inviter.
      const verified = action.inviter;
      if (verified && inviter.accountId !== verified.accountId && !seatOf(s, verified.accountId)) {
        inviter.accountId = verified.accountId;
        inviter.friendId = verified.friendId;
      }
      const added = addInvites(s, inviter.accountId ?? "", action.list, now);
      if (added === 0 && s.order.length + s.invites.filter((i) => inviteOpen(i, now)).length >= CONFIG.MAX_PLAYERS)
        return fail(prev, inviter.id, "ROOM_FULL", "This room is full.");
      return done();
    }

    case "invite-status": {
      const invite = s.invites.find((i) => i.id === action.inviteId);
      if (!invite) return { state: prev, events };
      invite.status = action.status;
      return done();
    }

    case "react": {
      const p = s.players[action.playerId];
      if (!p || (p.lastReact > 0 && now - p.lastReact < CONFIG.REACT_MIN_MS)) return { state: prev, events };
      p.lastReact = now || 1;
      return { state: s, events: [{ type: "reaction", playerId: action.playerId, emoji: action.emoji }] };
    }

    case "hide": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can hide answers.");
      const r = s.round;
      if (!r) return { state: prev, events };
      if (s.phase === "vote" && r.options) {
        // Hiding works on any answer, including the real one (which then just leaves the vote),
        // so the host can't learn which answer is real by trying.
        const option = r.options.find((o) => o.id === action.target && !o.hidden);
        if (!option) return { state: prev, events };
        option.hidden = true;
        for (const [voter, choice] of Object.entries(r.votes)) if (choice === option.id) delete r.votes[voter];
        if (r.options.filter((o) => !o.hidden).length === 0) toReveal(s, now, scale);
        else checkEarlyEnd(s, now, scale);
        return done();
      }
      return { state: prev, events };
    }

    case "skip": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can skip.");
      if (s.race && s.phase !== "final") return fail(prev, action.playerId, "BAD_PHASE", "Players skip puzzles themselves in a race.");
      const r = s.round;
      if (!r || !["intro", "play", "write", "vote"].includes(s.phase)) return { state: prev, events };
      r.skipped = true;
      s.paused = null;
      toReveal(s, now, scale);
      return done();
    }

    case "kick": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can remove players.");
      if (action.target === action.playerId || !s.players[action.target]) return { state: prev, events };
      const kicked = s.players[action.target]!;
      s.banned.push(kicked.token);
      if (kicked.accountId) s.bannedAccounts.push(kicked.accountId);
      removePlayer(s, action.target);
      if (s.round) {
        delete s.round.fakes[action.target];
        delete s.round.votes[action.target];
        delete s.round.solves[action.target];
        delete s.round.locked[action.target];
      }
      if (s.race) delete s.race.runs[action.target];
      ensureHost(s);
      events.push({ type: "kicked", playerId: action.target });
      checkEarlyEnd(s, now, scale);
      return done();
    }

    case "again": {
      if (s.hostId !== action.playerId) return fail(prev, action.playerId, "NOT_HOST", "Only the host can restart.");
      if (s.phase !== "final") return fail(prev, action.playerId, "BAD_PHASE", "The game isn't over yet.");
      resetForLobby(s);
      return done();
    }

    case "tick": {
      if (s.deadline === null || now < s.deadline) return { state: prev, events };
      advance(s, now, scale, look);
      return done();
    }
  }
}
