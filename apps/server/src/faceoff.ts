// Face-offs: a player challenges a friend; both race through the same puzzles for a fixed time.
// State lives in D1. The server owns the clock and the answers. Live updates go out through the hub.
import {
  CONFIG,
  FACEOFF,
  PACKS,
  buildBoard,
  cleanText,
  evaluateGuess,
  faceoffItem,
  faceoffPoints,
  faceoffWinner,
  wordTokens,
  type CreateFaceoffBody,
  type FaceoffGuessBody,
  type FaceoffPuzzle,
  type FaceoffRun,
  type FaceoffSummary,
  type FaceoffTurn,
  type HubMessage,
  type Item,
} from "@initle/core";
import { getServerByName } from "partyserver";
import { ensureSchema, loadCustomPacks } from "./db";
import { HUB_ROOM } from "./hub";
import type { Player } from "./social";

type Row = {
  id: string;
  challenger: string;
  opponent: string;
  packs: string;
  duration_ms: number;
  seed: number;
  status: FaceoffSummary["status"];
  waiting_until: number;
  live: number;
  created_at: number;
  finished_at: number | null;
};
type RunRow = { faceoff_id: string; player_id: string; started_at: number; idx: number; stage: number; locked: string; solved: number; points: number; guesses: number };

export class FaceoffError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const fail = (status: number, message: string): never => {
  throw new FaceoffError(status, message);
};

function randomId(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(10))].map((b) => alphabet[b % alphabet.length]).join("");
}

export async function hubNotify(env: Env, ids: string[], msg: HubMessage) {
  try {
    const hub = await getServerByName(env.Hub, HUB_ROOM);
    await hub.notify(ids, msg);
  } catch (e) {
    console.error("hub notify", e);
  }
}

export async function hubOnline(env: Env, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  try {
    const hub = await getServerByName(env.Hub, HUB_ROOM);
    return new Set(await hub.online(ids));
  } catch (e) {
    console.error("hub online", e);
    return new Set();
  }
}

/** Durations players can pick; tests may add a short one (FACEOFF_TEST_MS, never set in production). */
function allowedDuration(env: Env, ms: number) {
  return FACEOFF.DURATIONS.includes(ms) || (!!env.FACEOFF_TEST_MS && Number(env.FACEOFF_TEST_MS) === ms);
}

async function loadPool(env: Env, packs: string[]): Promise<{ pool: Item[]; names: Record<string, string> }> {
  const names: Record<string, string> = {};
  const pool: Item[] = [];
  for (const id of packs) {
    const p = PACKS[id];
    if (p) {
      names[id] = p.name;
      pool.push(...p.items);
    }
  }
  const custom = packs.filter((p) => p.startsWith("c_"));
  if (custom.length)
    for (const c of await loadCustomPacks(env.DB, custom)) {
      names[c.id] = c.name;
      pool.push(...c.items);
    }
  return { pool, names };
}

const runEnd = (row: Row, run: RunRow) => run.started_at + row.duration_ms;

function runJson(row: Row, run: RunRow): FaceoffRun {
  return { startedAt: run.started_at, endsAt: runEnd(row, run), solved: run.solved, points: run.points, guesses: run.guesses };
}

async function load(env: Env, id: string) {
  await ensureSchema(env.DB);
  const [rows, runs] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM faceoffs WHERE id = ?").bind(id),
    env.DB.prepare("SELECT * FROM faceoff_runs WHERE faceoff_id = ?").bind(id),
  ]);
  const row = (rows!.results?.[0] as Row | undefined) ?? null;
  return row ? { row, runs: (runs!.results ?? []) as RunRow[] } : null;
}

async function loadMine(env: Env, me: Player, id: string) {
  const f = await load(env, id);
  if (!f || (f.row.challenger !== me.id && f.row.opponent !== me.id)) fail(404, "That face-off doesn't exist.");
  return f!;
}

/**
 * Close the face-off if it's over: both runs played out (done), or a week passed (expired).
 * The request that closes it tells both players.
 */
async function settle(env: Env, row: Row, runs: RunRow[], now: number): Promise<Row> {
  if (row.status !== "open") return row;
  const both = runs.length === 2 && runs.every((r) => now >= runEnd(row, r) + FACEOFF.GRACE_MS);
  const expired = !both && now - row.created_at > FACEOFF.EXPIRE_MS && runs.every((r) => now >= runEnd(row, r) + FACEOFF.GRACE_MS);
  if (!both && !expired) return row;
  const status = both ? "done" : "expired";
  const res = await env.DB.prepare("UPDATE faceoffs SET status = ?, finished_at = ? WHERE id = ? AND status = 'open'").bind(status, now, row.id).run();
  if (res.meta.changes && both) await hubNotify(env, [row.challenger, row.opponent], { type: "done", id: row.id });
  return { ...row, status, finished_at: now };
}

async function summaries(env: Env, rows: Row[], runs: RunRow[], now: number): Promise<FaceoffSummary[]> {
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.challenger, r.opponent]))];
  const { results } = await env.DB.prepare(`SELECT id, name, avatar FROM players WHERE id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ id: string; name: string; avatar: string }>();
  const people = new Map((results ?? []).map((p) => [p.id, p]));
  const who = (id: string) => people.get(id) ?? { id, name: "Someone", avatar: "❔" };
  const out: FaceoffSummary[] = [];
  for (const raw of rows) {
    const mine = runs.filter((r) => r.faceoff_id === raw.id);
    const row = await settle(env, raw, mine, now);
    const packs = row.packs.split(",");
    const byId = Object.fromEntries(mine.map((r) => [r.player_id, runJson(row, r)]));
    let winner: string | null = null;
    if (row.status === "done") {
      const a = byId[row.challenger]!;
      const b = byId[row.opponent]!;
      const w = faceoffWinner(a, b);
      winner = w === "draw" ? "draw" : w === "a" ? row.challenger : row.opponent;
    }
    out.push({
      id: row.id,
      challenger: who(row.challenger),
      opponent: who(row.opponent),
      packs,
      packNames: packs.map((p) => PACKS[p]?.name ?? "Custom pack"),
      durationMs: row.duration_ms,
      status: row.status,
      live: !!row.live,
      createdAt: row.created_at,
      runs: byId,
      winner,
    });
  }
  return out;
}

export async function createFaceoff(env: Env, me: Player, body: CreateFaceoffBody): Promise<FaceoffSummary> {
  await ensureSchema(env.DB);
  if (body.opponent === me.id) fail(400, "You can't challenge yourself.");
  if (!allowedDuration(env, body.durationMs)) fail(400, "Pick 1, 2 or 3 minutes.");
  const friend = await env.DB.prepare("SELECT 1 AS ok FROM friends WHERE player_id = ? AND friend_id = ?").bind(me.id, body.opponent).first();
  if (!friend) fail(400, "You can only challenge friends.");
  const packs = [...new Set(body.packs)];
  const { pool } = await loadPool(env, packs);
  if (pool.length === 0) fail(400, "Those packs have no puzzles.");
  const now = Date.now();
  const row: Row = {
    id: randomId(),
    challenger: me.id,
    opponent: body.opponent,
    packs: packs.join(","),
    duration_ms: body.durationMs,
    seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
    status: "open",
    waiting_until: now + FACEOFF.WAIT_TTL_MS,
    live: 0,
    created_at: now,
    finished_at: null,
  };
  await env.DB.prepare(
    "INSERT INTO faceoffs (id, challenger, opponent, packs, duration_ms, seed, status, waiting_until, live, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, 0, ?)",
  )
    .bind(row.id, row.challenger, row.opponent, row.packs, row.duration_ms, row.seed, row.waiting_until, row.created_at)
    .run();
  const [summary] = await summaries(env, [row], [], now);
  await hubNotify(env, [body.opponent], { type: "invite", faceoff: summary! });
  return summary!;
}

/** Recent face-offs I'm in, newest first. */
export async function listFaceoffs(env: Env, me: Player): Promise<FaceoffSummary[]> {
  await ensureSchema(env.DB);
  const since = Date.now() - 2 * FACEOFF.EXPIRE_MS;
  const { results } = await env.DB.prepare(
    "SELECT * FROM faceoffs WHERE (challenger = ?1 OR opponent = ?1) AND created_at > ?2 ORDER BY created_at DESC LIMIT 30",
  )
    .bind(me.id, since)
    .all<Row>();
  const rows = results ?? [];
  if (rows.length === 0) return [];
  const runs = await env.DB.prepare(`SELECT * FROM faceoff_runs WHERE faceoff_id IN (${rows.map(() => "?").join(",")})`)
    .bind(...rows.map((r) => r.id))
    .all<RunRow>();
  return summaries(env, rows, runs.results ?? [], Date.now());
}

function puzzleJson(row: Row, pool: Item[], run: RunRow, names: Record<string, string>): FaceoffPuzzle {
  const item = faceoffItem(pool, row.seed, run.idx);
  return {
    index: run.idx,
    pack: names[item.pack] ?? "Custom pack",
    wordCount: wordTokens(item.text).length,
    board: buildBoard(item.text, run.stage, new Set(JSON.parse(run.locked) as number[]), false),
    stage: run.stage,
    hint: run.stage >= 2 ? item.hint : null,
  };
}

/** One face-off, plus my current puzzle if my run is going. */
export async function getFaceoff(env: Env, me: Player, id: string): Promise<{ faceoff: FaceoffSummary; puzzle: FaceoffPuzzle | null; serverNow: number }> {
  const { row, runs } = await loadMine(env, me, id);
  const now = Date.now();
  const [faceoff] = await summaries(env, [row], runs, now);
  const mine = runs.find((r) => r.player_id === me.id);
  let puzzle: FaceoffPuzzle | null = null;
  if (mine && now < runEnd(row, mine) + FACEOFF.GRACE_MS) {
    const { pool, names } = await loadPool(env, row.packs.split(","));
    puzzle = puzzleJson(row, pool, mine, names);
  }
  return { faceoff: faceoff!, puzzle, serverNow: now };
}

/** The challenger's waiting screen: "I'm still here, start live if they accept". */
export async function waitFaceoff(env: Env, me: Player, id: string, waiting: boolean) {
  const { row } = await loadMine(env, me, id);
  if (row.challenger !== me.id) fail(403, "Only the challenger waits.");
  await env.DB.prepare("UPDATE faceoffs SET waiting_until = ? WHERE id = ?").bind(waiting ? Date.now() + FACEOFF.WAIT_TTL_MS : 0, id).run();
  return { ok: true };
}

/**
 * Start my run. The opponent accepting while the challenger is still on the waiting screen starts a live
 * race for both; otherwise only my run starts and the other player plays theirs whenever.
 */
export async function playFaceoff(env: Env, me: Player, id: string): Promise<{ startAt: number; live: boolean }> {
  const { row, runs } = await loadMine(env, me, id);
  const now = Date.now();
  if (row.status !== "open") fail(400, row.status === "declined" ? "This face-off was declined." : "This face-off is over.");
  const mine = runs.find((r) => r.player_id === me.id);
  if (mine) return { startAt: mine.started_at, live: !!row.live };
  const startAt = now + FACEOFF.COUNTDOWN_MS;
  const insert = (playerId: string) =>
    env.DB.prepare("INSERT OR IGNORE INTO faceoff_runs (faceoff_id, player_id, started_at) VALUES (?, ?, ?)").bind(id, playerId, startAt);
  const challengerWaiting = me.id === row.opponent && row.waiting_until > now && !runs.some((r) => r.player_id === row.challenger);
  if (challengerWaiting) {
    await env.DB.batch([insert(row.opponent), insert(row.challenger), env.DB.prepare("UPDATE faceoffs SET live = 1, waiting_until = 0 WHERE id = ?").bind(id)]);
    await hubNotify(env, [row.challenger, row.opponent], { type: "live", id, startAt });
    return { startAt, live: true };
  }
  await env.DB.batch([insert(me.id), ...(me.id === row.challenger ? [env.DB.prepare("UPDATE faceoffs SET waiting_until = 0 WHERE id = ?").bind(id)] : [])]);
  return { startAt, live: false };
}

export async function declineFaceoff(env: Env, me: Player, id: string) {
  const { row, runs } = await loadMine(env, me, id);
  if (row.opponent !== me.id) fail(403, "Only the challenged player can decline.");
  if (runs.some((r) => r.player_id === me.id)) fail(400, "You've already played.");
  if (row.status !== "open") return { ok: true };
  await env.DB.prepare("UPDATE faceoffs SET status = 'declined', finished_at = ? WHERE id = ? AND status = 'open'").bind(Date.now(), id).run();
  await hubNotify(env, [row.challenger], { type: "declined", id, by: me.id });
  return { ok: true };
}

/** A guess, a reveal (one more letter stage) or a skip on my current puzzle. */
export async function guessFaceoff(env: Env, me: Player, id: string, body: FaceoffGuessBody): Promise<FaceoffTurn> {
  const { row, runs } = await loadMine(env, me, id);
  const run = runs.find((r) => r.player_id === me.id);
  if (!run) fail(400, "Start your run first.");
  const now = Date.now();
  if (now < run!.started_at - 500) fail(400, "Not yet! Wait for the countdown.");
  if (now > runEnd(row, run!) + FACEOFF.GRACE_MS) fail(409, "Time's up!");
  const { pool, names } = await loadPool(env, row.packs.split(","));
  if (pool.length === 0) fail(400, "Those packs have no puzzles.");
  // A double tap or a stale tab: answer with where the run actually is.
  if (body.index !== run!.idx) return { puzzle: puzzleJson(row, pool, run!, names), newlyLocked: 0, run: runJson(row, run!) };
  if (!body.skip && !body.reveal && !body.guess) fail(400, "Type a guess.");

  const item = faceoffItem(pool, row.seed, run!.idx);
  const locked = JSON.parse(run!.locked) as number[];
  const total = wordTokens(item.text).length;
  const result =
    body.skip || body.reveal ? { newlyLocked: [] as number[], solved: false } : evaluateGuess(item.text, item.aliases, cleanText(body.guess), locked.filter((i) => i < total));
  const next = { ...run! };
  next.guesses += body.skip || body.reveal ? 0 : 1;
  let ended: FaceoffTurn["ended"];
  if (result.solved) {
    const points = faceoffPoints(run!.stage);
    next.solved += 1;
    next.points += points;
    ended = { answer: item.text, solved: true, points };
  } else if (body.skip || run!.stage >= CONFIG.STAGES - 1) {
    ended = { answer: item.text, solved: false, points: 0 };
  }
  if (ended) {
    next.idx += 1;
    next.stage = 0;
    next.locked = "[]";
  } else {
    next.stage = Math.min(run!.stage + 1, CONFIG.STAGES - 1);
    next.locked = JSON.stringify([...locked, ...result.newlyLocked]);
  }
  // Only one update per puzzle state wins, so two quick requests can't both score.
  const res = await env.DB.prepare(
    "UPDATE faceoff_runs SET idx = ?, stage = ?, locked = ?, solved = ?, points = ?, guesses = ? WHERE faceoff_id = ? AND player_id = ? AND idx = ? AND stage = ?",
  )
    .bind(next.idx, next.stage, next.locked, next.solved, next.points, next.guesses, id, me.id, run!.idx, run!.stage)
    .run();
  if (!res.meta.changes) {
    const fresh = (await load(env, id))!.runs.find((r) => r.player_id === me.id)!;
    return { puzzle: puzzleJson(row, pool, fresh, names), newlyLocked: 0, run: runJson(row, fresh) };
  }
  if (ended?.solved) {
    const other = row.challenger === me.id ? row.opponent : row.challenger;
    await hubNotify(env, [other, me.id], { type: "score", id, player: me.id, solved: next.solved, points: next.points });
  }
  return { puzzle: puzzleJson(row, pool, next, names), ended, newlyLocked: result.newlyLocked.length, run: runJson(row, next) };
}
