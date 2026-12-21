// Puzzle content (#31), at scale (#103, #82 D18): packs and puzzles live in D1 (migrations/0008-0020) and are edited in
// the D1 console. Nothing loads the catalogue: every read is an indexed query (SQL below; test/scale.test.ts explains
// each one against 600k titles). An isolate caches only small things, for CACHE_MS (a console edit shows within that):
// the packs list, the Daily of a date and single puzzles by id (a bounded LRU).
// Puzzles are checked when written (the CHECKs and triggers of the migrations; the import pipeline). One that fails
// the core checks when read (a console edit) is skipped by every pick, with an error logged; a puzzle already in play
// (a Solo puzzle being played, a scheduled Daily) is still served.
import { type Item, MINUTE_MS, type PackSummary, chunk, cryptoRandom as random, dayDate, dayNumber, hmacSign, initials, parseJson, permute, puzzleProblems, setBounded, shuffle, utf8 } from "@initle/core";
import { placeholders } from "./db";

export type Pack = {
  id: string;
  name: string;
  category: string;
  description: string;
  /** Playable titles in the pack, the ones at its bar (packs.puzzle_count). */
  count: number;
  /** Its highest number given (packs.next_seq - 1): numbers run 1..maxSeq, with gaps (deleted, or dropped below the bar). */
  maxSeq: number;
};

/** How long an isolate keeps what it read: a console edit shows within this long. */
export const CACHE_MS = 5 * MINUTE_MS;
/** Single puzzles kept per isolate (least recently used go first). */
export const PUZZLE_CACHE_SIZE = 2_000;
/** Below this many unused puzzles, the scheduled job warns: time to add puzzles. */
export const LOW_UNUSED = 60;
/**
 * Dates the scheduled job keeps picked: yesterday (UTC; UTC-12 is still on it), today and the next 2, so even UTC+14
 * (a day ahead of UTC from 10:00 UTC) has its today and tomorrow picked before it gets there (#91, #82 D16).
 */
const AHEAD_DAYS = 2;
/** Days between a Daily and its repeat when no unused puzzle is left: nothing repeats within a year. */
export const REPEAT_DAYS = 365;
/** Values per IN list: D1 binds at most 100 per statement. */
const IN_MAX = 90;
/** Positions a Solo pick looks up per trip: the next one, plus room for gaps left by deleted puzzles. */
const SOLO_BATCH = 16;
/** Random (pack, number) probes per Daily pick, looked up in one trip. */
const DAILY_PROBES = 16;

const COLS = "id, pack_id, answer, hint, aliases, about, seq";
/** Only titles at their pack's bar are drawn (#144, migrations/0020); the others are gaps, like deleted ones. */
const AT_BAR = "popularity >= (SELECT min_popularity FROM packs WHERE id = puzzles.pack_id)";
/** Titles whose initials the scheduled job fills per round (fillInitials), and rounds per run. */
const INITIALS_BATCH = 500;
const INITIALS_ROUNDS = 10;
/** Titles the scheduled job numbers per round when a bar was lowered (numberAtBar), and rounds per run. */
const NUMBER_BATCH = 1_000;
const NUMBER_ROUNDS = 10;

/** Every catalogue query. Each is an index seek (test/scale.test.ts checks the plans). */
export const SQL = {
  /** The packs in picker order, with their counts and highest numbers. */
  packs: "SELECT id, name, category, description, puzzle_count AS count, next_seq - 1 AS max_seq FROM packs ORDER BY sort_order",
  byId: `SELECT ${COLS} FROM puzzles WHERE id = ?`,
  byIds: (n: number) => `SELECT ${COLS} FROM puzzles WHERE id IN (${placeholders(n)})`,
  bySeqs: (n: number) => `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_pack_seq WHERE pack_id = ? AND seq IN (${placeholders(n)}) AND ${AT_BAR}`,
  byDate: `SELECT ${COLS} FROM puzzles WHERE daily_date = ?`,
  byDates: (n: number) => `SELECT ${COLS}, daily_date FROM puzzles WHERE daily_date IN (${placeholders(n)})`,
  /** Which of these numbers of a pack are unused puzzles (the Daily pick's probes). */
  unusedBySeqs: (n: number) => `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ? AND seq IN (${placeholders(n)}) AND daily_date IS NULL AND ${AT_BAR}`,
  /** The first unused puzzle of a pack from a number on, and (wrapping round) the first one before it. */
  unusedFrom: `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ?1 AND daily_date IS NULL AND seq >= ?2 AND ${AT_BAR} ORDER BY seq LIMIT 1`,
  unusedBefore: `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ?1 AND daily_date IS NULL AND seq < ?2 AND ${AT_BAR} ORDER BY seq LIMIT 1`,
  /** UNIQUE daily_date and this guard make one winner per date. */
  setDaily: "UPDATE puzzles SET daily_date = ?1 WHERE id = ?2 AND daily_date IS NULL AND NOT EXISTS (SELECT 1 FROM puzzles WHERE daily_date = ?1)",
  /** Unused playable puzzles, counted up to LOW_UNUSED only. */
  unusedLeft: `SELECT COUNT(*) AS n FROM (SELECT 1 FROM puzzles INDEXED BY puzzles_unused WHERE daily_date IS NULL AND seq IS NOT NULL AND ${AT_BAR} LIMIT ${LOW_UNUSED})`,
  /** Titles whose initials are still to compute ('': inserted without them, or their answer changed). */
  initialsMissing: "SELECT id, answer FROM puzzles WHERE initials = '' AND id NOT IN (SELECT value FROM json_each(?2)) LIMIT ?1",
  /** Sets them from a JSON list of {id, answer, initials}, unless the answer changed meanwhile. */
  setInitials:
    "UPDATE puzzles SET initials = j.value ->> 'initials' FROM json_each(?) AS j WHERE puzzles.id = j.value ->> 'id' AND puzzles.answer = j.value ->> 'answer'",
  /** Titles at their pack's bar with no number yet (the bar was lowered), in random order: a seek per pack. */
  unnumbered: `SELECT p.id, p.pack_id FROM packs CROSS JOIN puzzles p INDEXED BY puzzles_pack_popularity ON p.pack_id = packs.id AND p.seq IS NULL AND p.popularity >= packs.min_popularity
    ORDER BY random() LIMIT ?`,
  /**
   * Numbers these titles of a pack (a JSON list of ids), in list order, from its next_seq on. Each is found by id: the
   * unary + keeps the planner off the (pack_id, seq) index, which would walk every unnumbered title of the pack per id.
   */
  numberIds: `UPDATE puzzles SET seq = (SELECT next_seq FROM packs WHERE id = ?1) + j.key FROM json_each(?2) AS j
    WHERE puzzles.id = j.value AND +puzzles.pack_id = ?1 AND +puzzles.seq IS NULL`,
  /** Then moves the pack's next_seq past them and counts its playable titles again. */
  numberedCount: `UPDATE packs SET next_seq = next_seq + json_array_length(?2),
    puzzle_count = (SELECT COUNT(*) FROM puzzles WHERE pack_id = ?1 AND seq IS NOT NULL AND popularity >= packs.min_popularity) WHERE id = ?1`,
  /** The player (by id, or by device token hash) and their places in these packs: one row per place, or one empty. */
  soloPlaces: (n: number) => `SELECT p.id AS player_id, s.pack_id, s.cycle, s.cycle_size, s.position, s.played
    FROM players p LEFT JOIN solo_progress s ON s.player_id = p.id AND s.pack_id IN (${placeholders(n)}) WHERE p.id = ?`,
  soloPlacesByToken: (n: number) => `SELECT d.player_id, s.pack_id, s.cycle, s.cycle_size, s.position, s.played
    FROM devices d LEFT JOIN solo_progress s ON s.player_id = d.player_id AND s.pack_id IN (${placeholders(n)}) WHERE d.token_hash = ?`,
  soloSave: `INSERT INTO solo_progress (player_id, pack_id, cycle, cycle_size, position, played, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (player_id, pack_id) DO UPDATE SET cycle = excluded.cycle, cycle_size = excluded.cycle_size,
               position = excluded.position, played = excluded.played, updated_at = excluded.updated_at`,
};

type Row = { id: string; pack_id: string; answer: string; hint: string; aliases: string; about: string | null; seq: number };
/** A puzzle as read, with why it can't be played (null: it can). */
export type Read = { item: Item; seq: number; problem: string | null };

function toRead(r: Row): Read {
  const aliases = parseJson(r.aliases);
  const ok = Array.isArray(aliases) && aliases.every((a) => typeof a === "string" && a.trim() !== "");
  const item: Item = { id: r.id, pack: r.pack_id, text: r.answer, hint: r.hint, aliases: ok ? (aliases as string[]) : [], ...(r.about ? { about: r.about } : {}) };
  const problem = ok ? (puzzleProblems([item]).get(item.id) ?? null) : "aliases must be a JSON list of answers";
  remember(item, r.seq, problem);
  return { item, seq: r.seq, problem };
}

/** What only a finished puzzle shows (Daily, Solo): the answer and its "About this" (#92), if it has one. */
export const ended = (item: Item) => ({ answer: item.text, ...(item.about ? { about: item.about } : {}) });

/** May a pick use it? One that fails the checks is skipped, logged (an edit in the console broke it). */
function playable(r: Read): boolean {
  if (r.problem) console.error(`Puzzle ${r.item.id} skipped: ${r.problem}`);
  return !r.problem;
}

/** One of `list`, with chances by `weight`; null if every weight is 0. */
function weighted<T>(list: readonly T[], weight: (t: T) => number): T | null {
  const total = list.reduce((sum, t) => sum + weight(t), 0);
  if (total <= 0) return null;
  let at = random() * total;
  for (const t of list) if ((at -= weight(t)) < 0 && weight(t) > 0) return t;
  return list.findLast((t) => weight(t) > 0) ?? null;
}

// ---------- caches ----------

let packsCache: { packs: Pack[]; at: number } | null = null;
let packsLoading: Promise<Pack[]> | null = null;
const puzzleCache = new Map<string, { read: Read; at: number }>();
const dailyCache = new Map<string, { item: Item; packName: string; at: number }>();

/** Tests only: forget what this isolate cached, so each test reads what it set up. */
export const testHooks = {
  forget() {
    packsCache = null;
    puzzleCache.clear();
    dailyCache.clear();
  },
};

function remember(item: Item, seq: number, problem: string | null) {
  setBounded(puzzleCache, item.id, { read: { item, seq, problem }, at: Date.now() }, PUZZLE_CACHE_SIZE);
}

/** The packs in picker order. `fresh`: read now (the scheduled job). D1 down: the copy in memory, if any. */
export function getPacks(db: D1Database, { fresh = false } = {}): Promise<Pack[]> {
  if (packsCache && !fresh && Date.now() - packsCache.at < CACHE_MS) return Promise.resolve(packsCache.packs);
  packsLoading ??= (async () => {
    try {
      const rows = (await db.prepare(SQL.packs).all<Omit<Pack, "maxSeq"> & { max_seq: number }>()).results;
      const packs = rows.map(({ max_seq, ...p }) => ({ ...p, maxSeq: max_seq }));
      packsCache = { packs, at: Date.now() };
      return packs;
    } catch (e) {
      if (!packsCache) throw e;
      console.error("Reading the packs failed; serving the copy in memory", e);
      return packsCache.packs;
    }
  })().finally(() => (packsLoading = null));
  return packsLoading;
}

export const packName = (packs: Pack[], id: string) => packs.find((p) => p.id === id)?.name ?? id;

/**
 * /api/packs, what every picker offers: the packs with playable titles, with their counts (`region` is the category;
 * the wire name stays). A pack with none (new, before its import) is left out.
 */
export function packSummaries(packs: Pack[]): PackSummary[] {
  return packs.filter((p) => p.count > 0).map((p) => ({ id: p.id, name: p.name, region: p.category, description: p.description, count: p.count }));
}

/** A puzzle by id (Solo progress names it), checked or not: one already in play still finishes. Null: no such puzzle. */
export async function getPuzzle(db: D1Database, id: string): Promise<Item | null> {
  const hit = puzzleCache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    puzzleCache.delete(id);
    puzzleCache.set(id, hit);
    return hit.read.item;
  }
  const row = await db.prepare(SQL.byId).bind(id).first<Row>();
  if (!row) return null;
  return toRead(row).item;
}

/** These puzzles by id (missing ones left out), checked or not. */
export async function getPuzzles(db: D1Database, ids: readonly string[]): Promise<Item[]> {
  const stmts = chunk(ids, IN_MAX).map((part) => db.prepare(SQL.byIds(part.length)).bind(...part));
  if (stmts.length === 0) return [];
  return (await db.batch<Row>(stmts)).flatMap((r) => r.results.map((row) => toRead(row).item));
}

/** The puzzles at these numbers of each pack (gaps left out; `unused`: only puzzles not yet a Daily), in one trip. */
async function bySeqs(db: D1Database, probes: Map<string, number[]>, { unused = false } = {}): Promise<Read[]> {
  const stmts = [...probes].flatMap(([pack, seqs]) => chunk(seqs, IN_MAX).map((part) => db.prepare((unused ? SQL.unusedBySeqs : SQL.bySeqs)(part.length)).bind(pack, ...part)));
  if (stmts.length === 0) return [];
  return (await db.batch<Row>(stmts)).flatMap((r) => r.results.map(toRead));
}

// ---------- rooms ----------

/** A number in 1..max not in `tried` (which gets it), or null when all are. */
function drawSeq(max: number, tried: Set<number>): number | null {
  if (tried.size >= max) return null;
  let seq: number;
  if (tried.size * 2 < max) {
    do seq = 1 + Math.floor(random() * max);
    while (tried.has(seq));
  } else {
    const left: number[] = [];
    for (let s = 1; s <= max; s++) if (!tried.has(s)) left.push(s);
    seq = left[Math.floor(random() * left.length)]!;
  }
  tried.add(seq);
  return seq;
}

/**
 * Up to `n` random puzzles of these packs, each at most once, leaving out `exclude`, any that fail the checks and any
 * `accept` refuses (a family game's filter, so it still gets `n`): random numbers drawn per pack (packs weighed by
 * numbers not yet tried), looked up by (pack, seq) in one trip per round. Null: a pack doesn't exist. With the pack
 * names, for the room.
 */
export async function randomPuzzles(
  db: D1Database,
  packIds: readonly string[],
  n: number,
  { exclude = new Set(), accept = () => true }: { exclude?: ReadonlySet<string>; accept?: (item: Item) => boolean } = {},
): Promise<{ names: Record<string, string>; items: Item[] } | null> {
  const all = await getPacks(db);
  const packs = [...new Set(packIds)].map((id) => all.find((p) => p.id === id));
  if (packs.some((p) => !p)) return null;
  const chosen = packs as Pack[];
  const names = Object.fromEntries(chosen.map((p) => [p.id, p.name]));
  const tried = new Map(chosen.map((p) => [p.id, new Set<number>()]));
  const left = (p: Pack) => p.maxSeq - tried.get(p.id)!.size;
  const got = new Map<string, Item>();
  for (let round = 0; round < 8 && got.size < n; round++) {
    const probes = new Map<string, number[]>();
    // A few more than needed: some numbers are gaps, excluded or fail the checks.
    for (let k = Math.ceil((n - got.size) * 1.25) + 2; k > 0; k--) {
      const pack = weighted(chosen, left);
      if (!pack) break;
      probes.set(pack.id, [...(probes.get(pack.id) ?? []), drawSeq(pack.maxSeq, tried.get(pack.id)!)!]);
    }
    if (probes.size === 0) break;
    for (const r of await bySeqs(db, probes)) if (!exclude.has(r.item.id) && accept(r.item) && playable(r)) got.set(r.item.id, r.item);
  }
  return { names, items: shuffle([...got.values()], random).slice(0, n) };
}

// ---------- Solo ----------

/** A player's place in one pack's Solo shuffle (a solo_progress row). */
type Place = { cycle: number; size: number; position: number; played: number };

/**
 * The key of one (player, pack, cycle) shuffle: 32 bits of an HMAC under the server's secret, domain-separated from
 * the progress tokens it also signs, so nobody can work out a player's order.
 */
export async function soloKey(secret: string, playerId: number, pack: string, cycle: number): Promise<number> {
  const mac = await hmacSign(secret, utf8(`solo-order\0${playerId}\0${pack}\0${cycle}`));
  return new DataView(mac.buffer).getUint32(0);
}

/**
 * The puzzle number at `position` of a cycle: first the numbers 1..size in the order shuffled by `key`, then the
 * numbers added since the cycle began, in order. Every number once per cycle.
 */
export function soloSeq(key: number, place: Place, position: number): number {
  return position >= place.size ? position + 1 : 1 + permute(position, place.size, key);
}

/** Where a cycle ends: after every number it shuffled and every one added since. */
const soloEnd = (place: Place, pack: Pack) => Math.max(place.size, pack.maxSeq);

export type SoloPick = { item: Item; remaining: number; cycled: boolean };
/**
 * Whose Solo: a player, or the hash of a device token (its player found in the same trip as the places), with the
 * server's secret that keys their shuffles.
 */
export type SoloPlayer = ({ playerId: number } | { tokenHash: string }) & { secret: string };

/**
 * The player's next Solo puzzle from these packs (#103). Each (player, pack) walks its own shuffle of the pack, kept
 * as a position (solo_progress): no repeats until every chosen pack is played through, then each starts a new cycle
 * (a new order). Puzzles added meanwhile join the end of the current cycle; deleted ones are skipped. The pack is
 * drawn weighed by the positions it has left. Three trips: the places, the next puzzle (one indexed lookup), the new
 * place. `remaining`: the chosen packs' puzzles not yet served this cycle (from the packs' counts).
 * Without a player (none, no secret, or writes paused): a random puzzle, nothing kept. Null: these packs have no puzzles.
 */
export async function soloNext(db: D1Database, who: SoloPlayer | null, packIds: readonly string[]): Promise<SoloPick | null> {
  const packs = (await getPacks(db)).filter((p) => packIds.includes(p.id) && p.count > 0);
  if (packs.length === 0) return null;
  const ids = packs.map((p) => p.id);
  const rows = who
    ? (
        await db
          .prepare("playerId" in who ? SQL.soloPlaces(ids.length) : SQL.soloPlacesByToken(ids.length))
          .bind(...ids, "playerId" in who ? who.playerId : who.tokenHash)
          .all<{ player_id: number; pack_id: string | null; cycle: number; cycle_size: number; position: number; played: number }>()
      ).results
    : [];
  const playerId = rows[0]?.player_id;
  if (!who || playerId === undefined) {
    const item = (await randomPuzzles(db, ids, 1))?.items[0];
    return item ? { item, remaining: packs.reduce((n, p) => n + p.count, 0) - 1, cycled: false } : null;
  }
  const places = new Map<string, Place>(
    packs.map((p) => {
      const r = rows.find((row) => row.pack_id === p.id);
      return [p.id, r ? { cycle: r.cycle, size: r.cycle_size, position: r.position, played: r.played } : { cycle: 0, size: p.maxSeq, position: 0, played: 0 }];
    }),
  );
  const changed = new Set<string>();
  const left = (p: Pack) => Math.max(0, soloEnd(places.get(p.id)!, p) - places.get(p.id)!.position);
  const remaining = () => packs.reduce((n, p) => n + (left(p) === 0 ? 0 : Math.max(0, p.count - places.get(p.id)!.played)), 0);
  let cycled = false;
  const newCycle = () => {
    for (const p of packs) {
      places.set(p.id, { cycle: places.get(p.id)!.cycle + 1, size: p.maxSeq, position: 0, played: 0 });
      changed.add(p.id);
    }
    cycled = true;
  };
  const save = () =>
    db.batch(
      [...changed].map((id) => {
        const { cycle, size, position, played } = places.get(id)!;
        return db.prepare(SQL.soloSave).bind(playerId, id, cycle, size, position, played, Date.now());
      }),
    );

  for (let tries = 0; tries < 8; tries++) {
    const pack = weighted(packs, left);
    if (!pack) {
      // Every chosen pack played through: all start again. (Twice in one request: nothing playable is left.)
      if (cycled) break;
      newCycle();
      continue;
    }
    const place = places.get(pack.id)!;
    const key = await soloKey(who.secret, playerId, pack.id, place.cycle);
    const positions: number[] = [];
    for (let at = place.position; at < Math.min(place.position + SOLO_BATCH, soloEnd(place, pack)); at++) positions.push(at);
    const seqs = positions.map((at) => soloSeq(key, place, at));
    const found = new Map((await bySeqs(db, new Map([[pack.id, seqs]]))).map((r) => [r.seq, r]));
    changed.add(pack.id);
    for (const [k, at] of positions.entries()) {
      place.position = at + 1;
      const r = found.get(seqs[k]!);
      if (r && playable(r)) {
        place.played++;
        await save();
        return { item: r.item, remaining: remaining(), cycled };
      }
    }
  }
  if (changed.size > 0) await save();
  return null;
}

// ---------- Daily ----------

async function dateRows(db: D1Database, dates: string[]): Promise<(Row & { daily_date: string })[]> {
  return (await db.prepare(SQL.byDates(dates.length)).bind(...dates).all<Row & { daily_date: string }>()).results;
}

/**
 * A random unused puzzle that passes the checks, or null if none is left. One trip: DAILY_PROBES random (pack,
 * number) slots, packs weighed by their numbers, so every slot is equally likely, looked up among the unused puzzles;
 * one of the hits is taken at random, so every unused puzzle is equally likely. No hit (few unused puzzles left): a
 * seek from a random number to the next unused puzzle (wrapping round) on the index of unused ones, pack by pack.
 * Null: no unused puzzle that passes the checks is left.
 */
export async function drawUnused(db: D1Database, packs: readonly Pack[]): Promise<Read | null> {
  const probes = new Map<string, number[]>();
  for (let k = 0; k < DAILY_PROBES; k++) {
    const pack = weighted(packs, (p) => p.maxSeq);
    if (!pack) return null;
    probes.set(pack.id, [...new Set([...(probes.get(pack.id) ?? []), 1 + Math.floor(random() * pack.maxSeq)])]);
  }
  const hits = (await bySeqs(db, probes, { unused: true })).filter(playable);
  if (hits.length > 0) return hits[Math.floor(random() * hits.length)]!;
  const open = packs.filter((p) => p.maxSeq > 0);
  for (let tries = 0; tries < 20 && open.length > 0; tries++) {
    const pack = weighted(open, (p) => p.maxSeq)!;
    const at = 1 + Math.floor(random() * pack.maxSeq);
    const [from, before] = await db.batch<Row>([db.prepare(SQL.unusedFrom).bind(pack.id, at), db.prepare(SQL.unusedBefore).bind(pack.id, at)]);
    const row = from!.results[0] ?? before!.results[0];
    if (!row) {
      open.splice(open.indexOf(pack), 1); // every puzzle of this pack has been a Daily
      continue;
    }
    const pick = toRead(row);
    if (playable(pick)) return pick; // else a broken puzzle: seek again from elsewhere
  }
  return null;
}

/**
 * Schedule a random unused puzzle as the Daily of `date` (drawUnused), unless one already is. UNIQUE daily_date and
 * the guarded UPDATE make it one winner: a second picker (the job and a request) gets the first one's puzzle.
 * Null: no unused puzzle is left.
 */
export async function pickDaily(db: D1Database, date: string): Promise<string | null> {
  const packs = (await getPacks(db)).filter((p) => p.maxSeq > 0);
  for (let tries = 0; tries < 20; tries++) {
    const pick = await drawUnused(db, packs);
    if (!pick) break;
    try {
      if ((await db.prepare(SQL.setDaily).bind(date, pick.item.id).run()).meta.changes === 1) return pick.item.id;
    } catch (e) {
      if (!/UNIQUE|daily_date is taken/.test(String(e))) throw e;
    }
    // Lost: either the date has its puzzle now (take it), or this puzzle was used meanwhile (try another).
    const winner = await db.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(date).first<{ id: string }>();
    if (winner) return winner.id;
  }
  console.error(`No unused puzzle left for the Daily of ${date}: add puzzles. Repeating the Daily of a year before`);
  return null;
}

/** Out of unused puzzles: the Daily `date` repeats is the latest one of REPEAT_DAYS, 2×, … before. */
async function repeatOf(db: D1Database, date: string): Promise<string | undefined> {
  const dates: string[] = [];
  for (let day = dayNumber(Date.parse(date)) - REPEAT_DAYS; day >= 1 && dates.length < IN_MAX; day -= REPEAT_DAYS) dates.push(dayDate(day));
  if (dates.length === 0) return undefined;
  const rows = await dateRows(db, dates);
  return dates.map((d) => rows.find((r) => r.daily_date === d)?.id).find((id) => id);
}

/**
 * The Daily of a calendar date (the player's local one, #91), by daily_date, cached per
 * date. Requests only read: the scheduled job picks ahead. Not picked (the job failed): picked now, with an error
 * logged so the alert fires. No unused puzzle left: the Daily of a year before, served again (not stored), so the
 * Daily never goes down. A scheduled Daily is served even if it fails the checks (it's locked): logged.
 */
export async function dailyPuzzle(db: D1Database, date: string): Promise<{ item: Item; packName: string }> {
  const hit = dailyCache.get(date);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  let row = await db.prepare(SQL.byDate).bind(date).first<Row>();
  if (!row) {
    console.error(`The Daily of ${date} wasn't picked ahead (did the scheduled job fail?): picking it now`);
    const id = (await pickDaily(db, date)) ?? (await repeatOf(db, date));
    if (!id) throw new Error(`No puzzle for the Daily of ${date}`);
    row = await db.prepare(SQL.byId).bind(id).first<Row>();
    if (!row) throw new Error(`The Daily of ${date} names puzzle ${id}, which doesn't exist`);
  }
  const { item, problem } = toRead(row);
  if (problem) console.error(`The Daily of ${date} (${item.id}) fails the checks, served anyway: ${problem}`);
  const daily = { item, packName: packName(await getPacks(db), item.pack), at: Date.now() };
  // A handful of dates are asked for at a time (±1 day of UTC, archive pages): keep the latest few.
  setBounded(dailyCache, date, daily, 16);
  return daily;
}

/** The scheduled job (wrangler.jsonc triggers): keep yesterday's (UTC) Daily, today's and the next AHEAD_DAYS dates picked. */
export async function pickAhead(db: D1Database, now = Date.now()): Promise<void> {
  await getPacks(db, { fresh: true });
  const dates = Array.from({ length: AHEAD_DAYS + 2 }, (_, k) => dayDate(dayNumber(now) - 1 + k));
  const picked = new Set((await dateRows(db, dates)).map((r) => r.daily_date));
  for (const date of dates) {
    if (!picked.has(date)) console.log(`Daily of ${date}: ${(await pickDaily(db, date)) ?? "none left, repeats a year-old one"}`);
  }
  const left = (await db.prepare(SQL.unusedLeft).first<{ n: number }>())!.n;
  if (left < LOW_UNUSED) console.warn(`Only ${left} unused puzzles left for the Daily: add more`);
}

/**
 * The scheduled job: the initials (core initials(), the board's rule, which SQL can't express) of the titles that have
 * none yet (migrations/0020: a console insert or an answer edit leaves them ''), a batch per round, a few rounds per
 * run. Returns how many it set.
 */
export async function fillInitials(db: D1Database): Promise<number> {
  let filled = 0;
  // Answers with no initials (the database refuses new ones; an older row could have one): logged, then left out of
  // the next rounds, so they never hold the others up.
  const skipped: string[] = [];
  for (let round = 0; round < INITIALS_ROUNDS; round++) {
    const rows = (await db.prepare(SQL.initialsMissing).bind(INITIALS_BATCH, JSON.stringify(skipped)).all<{ id: string; answer: string }>()).results;
    const set = rows.map((r) => ({ ...r, initials: initials(r.answer) }));
    for (const r of set) {
      if (r.initials) continue;
      console.error(`Puzzle ${r.id} has no initials: its answer has no letters or digits`);
      skipped.push(r.id);
    }
    const ok = set.filter((r) => r.initials);
    if (ok.length > 0) filled += (await db.prepare(SQL.setInitials).bind(JSON.stringify(ok)).run()).meta.changes;
    if (rows.length < INITIALS_BATCH) break;
  }
  return filled;
}

/**
 * The scheduled job: number the titles a lowered bar let in (migrations/0020), in random order, so a Solo cycle that
 * serves numbers added since it began, in order, doesn't serve them by popularity. Per pack, in one transaction: the
 * numbers from next_seq on, then the pack's next_seq and count. Returns how many it numbered.
 */
export async function numberAtBar(db: D1Database): Promise<number> {
  let numbered = 0;
  for (let round = 0; round < NUMBER_ROUNDS; round++) {
    const rows = (await db.prepare(SQL.unnumbered).bind(NUMBER_BATCH).all<{ id: string; pack_id: string }>()).results;
    const byPack = new Map<string, typeof rows>();
    for (const r of rows) byPack.set(r.pack_id, [...(byPack.get(r.pack_id) ?? []), r]);
    if (byPack.size > 0) {
      const results = await db.batch(
        [...byPack].flatMap(([pack, list]) => {
          const ids = JSON.stringify(list.map((r) => r.id));
          return [db.prepare(SQL.numberIds).bind(pack, ids), db.prepare(SQL.numberedCount).bind(pack, ids)];
        }),
      );
      numbered += results.filter((_, k) => k % 2 === 0).reduce((n, r) => n + r.meta.changes, 0);
    }
    if (rows.length < NUMBER_BATCH) break;
  }
  return numbered;
}
