// What one player (or the stage screen, me = "") may see of the authoritative room. This file is in the browser
// bundle: it never touches the packs; a race run carries its current puzzle.
import { CONFIG, INVITE_TTL_MS } from "./config";
import { raceRanking } from "./race/rules";
import { isRoundLive, isRoundRevealed } from "./room-state/phases";
import { areLengthsShown, isHintShown, revealedPositions } from "./stages";
import { tokenize } from "./text";
import type { Award, BoardTile, Room, RoundState, View } from "./types";

type ViewRace = NonNullable<View["race"]>;

/** Project the authoritative room into what one player (or the stage, me = "") may see. */
export function toView(room: Room, me: string, now: number): View {
  const players = buildViewPlayers(room);
  const invites = buildViewInvites(room, me, now);
  const round = room.round && room.phase !== "lobby" ? buildViewRound(room, room.round, me) : null;
  const reveal = buildReveal(room);
  const race = room.race ? buildViewRace(room, me) : null;
  const standings = buildStandings(room, race);
  // Awards count Classic rounds; a race has its own results.
  const awards = room.phase === "final" && room.settings.mode !== "race" ? computeAwards(room) : null;
  return {
    code: room.code,
    me,
    hostId: room.hostId,
    phase: room.phase,
    settings: room.settings,
    packNames: room.packNames,
    deadline: room.deadline,
    paused: room.paused,
    serverNow: now,
    players,
    invites,
    round,
    reveal,
    standings,
    awards,
    race,
  };
}

function buildViewPlayers(room: Room): View["players"] {
  const round = room.round;
  const progressShown = round !== null && isRoundLive(room.phase);
  return room.order.map((id) => {
    const player = room.players[id]!;
    return {
      id,
      name: player.name,
      avatar: player.avatar,
      friendId: player.friendId ?? null,
      score: player.score,
      connected: player.connected,
      host: room.hostId === id,
      progress: progressShown ? (round.locked[id]?.length ?? 0) : 0,
      ready: hasDoneTask(room, id),
    };
  });
}

/** Done with the current phase's task: solved, wrote a fake, or voted. */
function hasDoneTask(room: Room, playerId: string): boolean {
  const round = room.round;
  if (!round) return false;
  if (room.phase === "play") return !!round.solves[playerId];
  if (room.phase === "write") return !!round.fakes[playerId];
  if (room.phase === "vote") return !!round.votes[playerId];
  return false;
}

/**
 * Invites for the lobby; a friend who holds a seat is in the player list instead (rooms saved before invites have
 * none). Whether a friend got a push says whether they have notifications on: only the one who invited them sees it.
 */
function buildViewInvites(room: Room, me: string, now: number): View["invites"] {
  const seated = new Set(room.order.map((id) => room.players[id]!.accountId).filter(Boolean));
  const myAccount = room.players[me]?.accountId;
  return (room.invites ?? [])
    .filter((invite) => !seated.has(invite.accountId))
    .map((invite) => ({
      id: invite.id,
      friendId: invite.friendId,
      name: invite.name,
      avatar: invite.avatar,
      status: invite.status === "open" && now - invite.at > INVITE_TTL_MS ? "expired" : invite.status,
      expiresAt: invite.at + INVITE_TTL_MS,
      ...(myAccount && myAccount === invite.inviterAccountId ? { notified: invite.notified === true } : {}),
    }));
}

function buildViewRound(room: Room, round: RoundState, me: string): NonNullable<View["round"]> {
  const intro = room.phase === "intro";
  const board = buildRoundBoard(room, round, me);
  return {
    index: round.index,
    total: room.plan.length,
    type: round.type,
    stage: intro ? -1 : round.stage,
    stages: CONFIG.STAGES,
    pack: room.packNames[round.item.pack] ?? round.item.pack,
    hint: isRoundRevealed(room.phase) || (round.type !== "fake" && !intro && isHintShown(round.stage)) ? round.item.hint : null,
    wordCount: countWords(board),
    multiplier: round.multiplier,
    board,
    mySolve: round.solves[me] ?? null,
    myFake: round.fakes[me] ?? null,
    options:
      room.phase === "vote" && round.options
        ? round.options.filter((o) => !o.hidden).map((o) => ({ id: o.id, text: o.text, mine: o.authors.includes(me) }))
        : null,
    myVote: round.votes[me] ?? null,
  };
}

/** The intro hides even the initials; Fake rounds show initials and lengths only; my locked words show whole. */
function buildRoundBoard(room: Room, round: RoundState, me: string): BoardTile[] {
  const mine = new Set(round.locked[me] ?? []);
  if (room.phase === "intro") return buildBoard(round.item.text, 0, mine, false).map(hideTile);
  const stage = round.type === "fake" ? 1 : round.stage;
  return buildBoard(round.item.text, stage, mine, isRoundRevealed(room.phase));
}

const hideTile = (tile: BoardTile): BoardTile => (tile.kind === "word" ? { ...tile, initial: "?", chars: [null], len: null } : tile);

const countWords = (board: BoardTile[]): number => board.filter((tile) => tile.kind === "word").length;

/**
 * Board tiles for a phrase at a reveal stage.
 * stage 0: initials only · 1+: word lengths · 3: + last letter · 4: + every other letter.
 */
export function buildBoard(text: string, stage: number, mine: ReadonlySet<number>, full: boolean): BoardTile[] {
  return tokenize(text).map((token): BoardTile => {
    if (token.kind === "punct") return { kind: "punct", text: token.text };
    const len = token.letters.length;
    const isMine = mine.has(token.index);
    const showAll = full || isMine || token.numeric;
    const shown = revealedPositions(len, stage);
    const chars = [...token.letters].map((c, i) => (showAll || shown.has(i) ? c.toUpperCase() : null));
    const lengthKnown = showAll || areLengthsShown(stage);
    return {
      kind: "word",
      index: token.index,
      initial: token.numeric ? token.letters : token.letters[0]!.toUpperCase(),
      len: lengthKnown ? len : null,
      chars: lengthKnown ? chars : [chars[0] ?? null],
      dim: token.dim,
      mine: isMine,
    };
  });
}

/** The answer and everyone's results, during the reveal and the scoreboard after it. */
function buildReveal(room: Room): View["reveal"] {
  const round = room.round;
  if (!round || !round.awarded || (room.phase !== "reveal" && room.phase !== "scoreboard")) return null;
  const awarded = round.awarded;
  return {
    answer: round.item.text,
    hint: round.item.hint,
    about: round.item.about ?? null,
    skipped: round.skipped,
    results: room.order.map((id) => ({
      id,
      points: awarded[id] ?? 0,
      stage: round.solves[id]?.stage ?? null,
      locked: round.locked[id]?.length ?? 0,
    })),
    options: round.options
      ? round.options.map((o) => ({ id: o.id, text: o.text, real: o.real, hidden: o.hidden, authors: o.authors, voters: votersFor(round, o.id) }))
      : null,
  };
}

function votersFor(round: RoundState, optionId: string): string[] {
  return Object.entries(round.votes)
    .filter(([, choice]) => choice === optionId)
    .map(([voter]) => voter);
}

function buildViewRace(room: Room, me: string): ViewRace {
  const race = room.race!;
  const run = race.runs[me];
  const racers = room.order.filter((id) => race.runs[id]);
  const scores = raceRanking(racers.map((id) => ({ id, solved: race.runs[id]!.solved, points: race.runs[id]!.points })));
  return {
    endsAt: race.endsAt,
    sittingOut: room.phase !== "intro" && !!room.players[me] && !run,
    puzzle: run && room.phase === "race" ? buildRacePuzzle(room, run) : null,
    last: run?.last ?? null,
    scores,
  };
}

function buildRacePuzzle(room: Room, run: NonNullable<Room["race"]>["runs"][string]): ViewRace["puzzle"] {
  const board = buildBoard(run.item.text, run.stage, new Set(run.locked), false);
  return {
    index: run.idx,
    pack: room.packNames[run.item.pack] ?? run.item.pack,
    wordCount: countWords(board),
    board,
    stage: run.stage,
    hint: isHintShown(run.stage) ? run.item.hint : null,
  };
}

/** Ranks once scores are shown: a race's from its own ranking, Classic's by score, equal scores sharing a rank. */
function buildStandings(room: Room, race: View["race"]): View["standings"] {
  if (room.race && room.phase === "final") return race!.scores.map((score) => ({ id: score.id, score: score.points, delta: 0, rank: score.rank }));
  if (!isRoundRevealed(room.phase)) return null;
  const sorted = [...room.order].sort((a, b) => room.players[b]!.score - room.players[a]!.score);
  let rank = 0;
  let lastScore: number | null = null;
  return sorted.map((id, i) => {
    const score = room.players[id]!.score;
    if (score !== lastScore) rank = i + 1;
    lastScore = score;
    return { id, score, delta: score - (room.prevScores[id] ?? score), rank };
  });
}

/** End-of-game titles for the best at each award counter (fastest: lowest; the rest: highest above zero). */
export function computeAwards(room: Room): Award[] {
  const stats = (id: string) => room.players[id]!.stats;
  const awards: Award[] = [];
  const bluffer = bestPlayer(room, (id) => stats(id).fooled, true);
  if (bluffer) awards.push({ title: "Best Bluffer", playerId: bluffer.id, detail: `fooled ${bluffer.value} ${bluffer.value === 1 ? "person" : "people"}` });
  const reader = bestPlayer(room, (id) => stats(id).foundReal, true);
  if (reader) awards.push({ title: "Lie Detector", playerId: reader.id, detail: `spotted the real one ${reader.value}×` });
  const fastest = bestPlayer(room, (id) => stats(id).fastest, false);
  if (fastest) awards.push({ title: "Quickest Draw", playerId: fastest.id, detail: `solved in ${(fastest.value / 1000).toFixed(1)}s` });
  const first = bestPlayer(room, (id) => stats(id).firstSolves, true);
  if (first) awards.push({ title: "First Blood", playerId: first.id, detail: `first to solve ${first.value}×` });
  return awards;
}

/** The first seat with the best value (highest above zero, or lowest), skipping seats with none. */
function bestPlayer(room: Room, valueOf: (id: string) => number | null, highest: boolean): { id: string; value: number } | null {
  let best: { id: string; value: number } | null = null;
  for (const id of room.order) {
    const value = valueOf(id);
    if (value === null || (highest && value <= 0)) continue;
    if (best === null || (highest ? value > best.value : value < best.value)) best = { id, value };
  }
  return best;
}
