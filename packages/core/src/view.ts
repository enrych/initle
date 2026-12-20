import { CONFIG, INVITE_TTL_MS } from "./config";
import { raceRanking } from "./race";
import { tokenize } from "./text";
import type { Award, BoardTile, Room, View } from "./types";

/** Which characters of a word are visible at a reveal stage. */
export function revealedPositions(len: number, stage: number): Set<number> {
  const shown = new Set<number>([0]);
  if (stage >= 3 && len >= 3) shown.add(len - 1);
  if (stage >= 4) for (let i = 0; i < len; i += 2) shown.add(i);
  return shown;
}

/**
 * Board tiles for a phrase at a reveal stage.
 * stage 0: initials only · 1+: word lengths · 3: + last letter · 4: + every other letter.
 */
export function buildBoard(text: string, stage: number, mine: ReadonlySet<number>, full: boolean): BoardTile[] {
  return tokenize(text).map((t): BoardTile => {
    if (t.kind === "punct") return { kind: "punct", text: t.text };
    const len = t.letters.length;
    const isMine = mine.has(t.index);
    const showAll = full || isMine || t.numeric;
    const shown = revealedPositions(len, stage);
    const chars = [...t.letters].map((c, i) => (showAll || shown.has(i) ? c.toUpperCase() : null));
    const lengthKnown = showAll || stage >= 1;
    return {
      kind: "word",
      index: t.index,
      initial: t.numeric ? t.letters : t.letters[0]!.toUpperCase(),
      len: lengthKnown ? len : null,
      chars: lengthKnown ? chars : [chars[0] ?? null],
      dim: t.dim,
      mine: isMine,
    };
  });
}

export function computeAwards(s: Room): Award[] {
  const awards: Award[] = [];
  const best = (score: (id: string) => number | null, higher = true) => {
    let winner: string | null = null;
    let value: number | null = null;
    for (const id of s.order) {
      const v = score(id);
      if (v === null || (higher && v <= 0)) continue;
      if (value === null || (higher ? v > value : v < value)) {
        winner = id;
        value = v;
      }
    }
    return winner && value !== null ? { id: winner, value } : null;
  };
  const stat = (id: string) => s.players[id]!.stats;

  const bluffer = best((id) => stat(id).fooled);
  if (bluffer) awards.push({ title: "Best Bluffer", playerId: bluffer.id, detail: `fooled ${bluffer.value} ${bluffer.value === 1 ? "person" : "people"}` });
  const reader = best((id) => stat(id).foundReal);
  if (reader) awards.push({ title: "Lie Detector", playerId: reader.id, detail: `spotted the real one ${reader.value}×` });
  const fastest = best((id) => stat(id).fastest, false);
  if (fastest) awards.push({ title: "Quickest Draw", playerId: fastest.id, detail: `solved in ${(fastest.value / 1000).toFixed(1)}s` });
  const first = best((id) => stat(id).firstSolves);
  if (first) awards.push({ title: "First Blood", playerId: first.id, detail: `first to solve ${first.value}×` });
  return awards;
}

/** Project the authoritative room into what one player (or the stage, me = "") may see. */
export function toView(s: Room, me: string, now: number): View {
  const r = s.round;
  const live = s.phase === "intro" || s.phase === "play" || s.phase === "write" || s.phase === "vote";
  const revealed = s.phase === "reveal" || s.phase === "scoreboard" || s.phase === "final";

  const ready = (id: string): boolean => {
    if (!r) return false;
    if (s.phase === "play") return !!r.solves[id];
    if (s.phase === "write") return !!r.fakes[id];
    if (s.phase === "vote") return !!r.votes[id];
    return false;
  };

  const players = s.order.map((id) => {
    const p = s.players[id]!;
    return {
      id,
      name: p.name,
      avatar: p.avatar,
      friendId: p.friendId ?? null,
      score: p.score,
      connected: p.connected,
      host: s.hostId === id,
      progress: r && live ? (r.locked[id]?.length ?? 0) : 0,
      ready: ready(id),
    };
  });

  // A friend who holds a seat is in the player list instead (rooms saved before invites have none).
  const seated = new Set(s.order.map((id) => s.players[id]!.accountId).filter(Boolean));
  // Whether a friend got a push says whether they have notifications on: only the one who invited them sees it.
  const myAccount = s.players[me]?.accountId;
  const invites: View["invites"] = (s.invites ?? [])
    .filter((i) => !seated.has(i.accountId))
    .map((i) => ({
      id: i.id,
      friendId: i.friendId,
      name: i.name,
      avatar: i.avatar,
      status: i.status === "open" && now - i.at > INVITE_TTL_MS ? "expired" : i.status,
      expiresAt: i.at + INVITE_TTL_MS,
      ...(myAccount && myAccount === i.inviterAccountId ?{ notified: i.notified === true } : {}),
    }));

  let round: View["round"] = null;
  if (r && s.phase !== "lobby") {
    const mine = new Set(r.locked[me] ?? []);
    const intro = s.phase === "intro";
    // Fake rounds show initials only (plus lengths).
    const stage = r.type === "fake" ? 1 : r.stage;
    let board = buildBoard(r.item.text, intro ? 0 : stage, mine, revealed);
    if (intro) board = board.map((t) => (t.kind === "word" ? { ...t, initial: "?", chars: [null], len: null } : t));
    round = {
      index: r.index,
      total: s.plan.length,
      type: r.type,
      stage: intro ? -1 : r.stage,
      stages: CONFIG.STAGES,
      pack: s.packNames[r.item.pack] ?? r.item.pack,
      hint: revealed || (r.type !== "fake" && !intro && r.stage >= 2) ? r.item.hint : null,
      wordCount: board.filter((t) => t.kind === "word").length,
      multiplier: r.multiplier,
      board,
      mySolve: r.solves[me] ?? null,
      myFake: r.fakes[me] ?? null,
      options:
        s.phase === "vote" && r.options
          ? r.options.filter((o) => !o.hidden).map((o) => ({ id: o.id, text: o.text, mine: o.authors.includes(me) }))
          : null,
      myVote: r.votes[me] ?? null,
    };
  }

  const reveal: View["reveal"] =
    r && r.awarded && (s.phase === "reveal" || s.phase === "scoreboard")
      ? {
          answer: r.item.text,
          hint: r.item.hint,
          about: r.item.about ?? null,
          skipped: r.skipped,
          results: s.order.map((id) => ({
            id,
            points: r.awarded![id] ?? 0,
            stage: r.solves[id]?.stage ?? null,
            locked: r.locked[id]?.length ?? 0,
          })),
          options: r.options
            ? r.options.map((o) => ({
                id: o.id,
                text: o.text,
                real: o.real,
                hidden: o.hidden,
                authors: o.authors,
                voters: Object.entries(r.votes)
                  .filter(([, v]) => v === o.id)
                  .map(([voter]) => voter),
              }))
            : null,
        }
      : null;

  // Race: never touches the packs (this file is in the browser bundle); the run carries its current puzzle.
  let race: View["race"] = null;
  if (s.race) {
    const run = s.race.runs[me];
    const scores = raceRanking(
      s.order.filter((id) => s.race!.runs[id]).map((id) => ({ id, solved: s.race!.runs[id]!.solved, points: s.race!.runs[id]!.points })),
    );
    let puzzle: NonNullable<View["race"]>["puzzle"] = null;
    if (run && s.phase === "race") {
      const board = buildBoard(run.item.text, run.stage, new Set(run.locked), false);
      puzzle = {
        index: run.idx,
        pack: s.packNames[run.item.pack] ?? run.item.pack,
        wordCount: board.filter((t) => t.kind === "word").length,
        board,
        stage: run.stage,
        hint: run.stage >= 2 ? run.item.hint : null,
      };
    }
    race = {
      endsAt: s.race.endsAt,
      sittingOut: s.phase !== "intro" && !!s.players[me] && !run,
      puzzle,
      last: run?.last ?? null,
      scores,
    };
  }

  let standings: View["standings"] = null;
  if (s.race && s.phase === "final") {
    standings = race!.scores.map((r) => ({ id: r.id, score: r.points, delta: 0, rank: r.rank }));
  } else if (revealed) {
    const sorted = [...s.order].sort((a, b) => s.players[b]!.score - s.players[a]!.score);
    let rank = 0;
    let lastScore: number | null = null;
    standings = sorted.map((id, i) => {
      const score = s.players[id]!.score;
      if (score !== lastScore) rank = i + 1;
      lastScore = score;
      return { id, score, delta: score - (s.prevScores[id] ?? score), rank };
    });
  }

  return {
    code: s.code,
    me,
    hostId: s.hostId,
    phase: s.phase,
    settings: s.settings,
    packNames: s.packNames,
    deadline: s.deadline,
    paused: s.paused,
    serverNow: now,
    players,
    invites,
    round,
    reveal,
    standings,
    // Awards count Classic rounds; a race has its own results.
    awards: s.phase === "final" && s.settings.mode !== "race" ? computeAwards(s) : null,
    race,
  };
}
