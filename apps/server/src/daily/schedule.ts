// The Daily's schedule: each date's puzzle is a random unused one, picked ahead by the hourly job, so requests only read.
import { type Puzzle, cryptoRandom, dayDate, dayNumber } from "@initle/core";
import { pickWeighted, randomNumberUpTo } from "../catalogue/draw";
import { type CheckedPuzzle, type Pack, type PuzzleRow, CACHE_MS, checkPuzzle, getPacks, isPlayable, packName, unusedPuzzlesAtNumbers } from "../catalogue/puzzles";
import { IN_MAX, LOW_UNUSED, SQL } from "../catalogue/queries";
import { TtlCache } from "../platform/ttl-cache";

/**
 * Dates the job keeps picked: yesterday (UTC; UTC-12 is still on it), today and the next 2, so even UTC+14 (a day
 * ahead of UTC from 10:00 UTC) has its today and tomorrow picked before it gets there.
 */
const AHEAD_DAYS = 2;
/** Days between a Daily and its repeat when no unused puzzle is left: nothing repeats within a year. */
export const REPEAT_DAYS = 365;
/** Random (pack, number) probes per Daily pick, looked up in one trip. */
const DAILY_PROBES = 16;
/** Seeks from a random number when no probe hit, and picks tried when another picker wins the race. */
const MAX_SEEKS = 20;
const MAX_PICKS = 20;
/** A handful of dates are asked for at a time (±1 day of UTC, archive pages): keep the latest few. */
const DAILY_CACHE_SIZE = 16;
const DATE_TAKEN = /UNIQUE|daily_date is taken/;

export type Daily = { item: Puzzle; packName: string };

const dailyCache = new TtlCache<string, Daily>({ ttlMs: CACHE_MS, maxEntries: DAILY_CACHE_SIZE });

/** Forget this isolate's Dailies, so the next read is D1's. */
export const forgetDailies = () => dailyCache.clear();

/**
 * The Daily of a calendar date (the player's local one), by daily_date, cached per date. Not picked (the job failed):
 * picked now, with an error logged so the alert fires. No unused puzzle left: the Daily of a year before, served
 * again (not stored), so the Daily never goes down. A scheduled Daily is served even if it fails the checks (it's
 * locked): logged.
 */
export async function dailyPuzzle(db: D1Database, date: string): Promise<Daily> {
  const cached = dailyCache.get(date);
  if (cached) return cached;
  const { item, problem } = checkPuzzle((await db.prepare(SQL.byDate).bind(date).first<PuzzleRow>()) ?? (await pickMissedDaily(db, date)));
  if (problem) console.error(`The Daily of ${date} (${item.id}) fails the checks, served anyway: ${problem}`);
  const daily = { item, packName: packName(await getPacks(db), item.pack) };
  dailyCache.set(date, daily);
  return daily;
}

async function pickMissedDaily(db: D1Database, date: string): Promise<PuzzleRow> {
  console.error(`The Daily of ${date} wasn't picked ahead (did the scheduled job fail?): picking it now`);
  const id = (await pickDaily(db, date)) ?? (await repeatOf(db, date));
  if (!id) throw new Error(`No puzzle for the Daily of ${date}`);
  const row = await db.prepare(SQL.byId).bind(id).first<PuzzleRow>();
  if (!row) throw new Error(`The Daily of ${date} names puzzle ${id}, which doesn't exist`);
  return row;
}

/** The hourly job: keep yesterday's (UTC) Daily, today's and the next AHEAD_DAYS dates picked. */
export async function pickAhead(db: D1Database, now = Date.now()): Promise<void> {
  await getPacks(db, { reload: true });
  const dates = Array.from({ length: AHEAD_DAYS + 2 }, (_, k) => dayDate(dayNumber(now) - 1 + k));
  const picked = new Set((await dateRows(db, dates)).map((r) => r.daily_date));
  for (const date of dates) {
    if (!picked.has(date)) console.log(`Daily of ${date}: ${(await pickDaily(db, date)) ?? "none left, repeats a year-old one"}`);
  }
  const left = (await db.prepare(SQL.unusedLeft).first<{ n: number }>())!.n;
  if (left < LOW_UNUSED) console.warn(`Only ${left} unused puzzles left for the Daily: add more`);
}

/**
 * Schedule a random unused puzzle as the Daily of `date`, unless one already is. UNIQUE daily_date and the guarded
 * UPDATE make it one winner: a second picker (the job and a request) gets the first one's puzzle.
 * Null: no unused puzzle is left.
 */
export async function pickDaily(db: D1Database, date: string): Promise<string | null> {
  const packs = (await getPacks(db)).filter((p) => p.maxSeq > 0);
  for (let tries = 0; tries < MAX_PICKS; tries++) {
    const pick = await drawUnused(db, packs);
    if (!pick) break;
    if (await claimDate(db, date, pick.item.id)) return pick.item.id;
    // Lost: either the date has its puzzle now (take it), or this puzzle was used meanwhile (try another).
    const winner = await db.prepare(SQL.idByDate).bind(date).first<{ id: string }>();
    if (winner) return winner.id;
  }
  console.error(`No unused puzzle left for the Daily of ${date}: add puzzles. Repeating the Daily of a year before`);
  return null;
}

/** Whether `puzzleId` became the Daily of `date`; false when the date or the puzzle was taken first. */
async function claimDate(db: D1Database, date: string, puzzleId: string): Promise<boolean> {
  try {
    return (await db.prepare(SQL.setDaily).bind(date, puzzleId).run()).meta.changes === 1;
  } catch (e) {
    if (!DATE_TAKEN.test(String(e))) throw e;
    return false;
  }
}

/**
 * A random unused puzzle that passes the checks, or null if none is left. One trip: DAILY_PROBES random (pack,
 * number) slots, packs weighed by their numbers, so every slot is equally likely, looked up among the unused puzzles;
 * one of the hits is taken at random, so every unused puzzle is equally likely. No hit (few unused puzzles left): a
 * seek from a random number to the next unused puzzle (wrapping round), pack by pack.
 */
export async function drawUnused(db: D1Database, packs: readonly Pack[]): Promise<CheckedPuzzle | null> {
  const probes = probeNumbers(packs);
  if (!probes) return null;
  const hits = (await unusedPuzzlesAtNumbers(db, probes)).filter(isPlayable);
  if (hits.length > 0) return hits[Math.floor(cryptoRandom() * hits.length)]!;
  return seekUnused(db, packs);
}

/** DAILY_PROBES random numbers by pack, or null when no pack has any. */
function probeNumbers(packs: readonly Pack[]): Map<string, number[]> | null {
  const probes = new Map<string, number[]>();
  for (let k = 0; k < DAILY_PROBES; k++) {
    const pack = pickWeighted(packs, (p) => p.maxSeq);
    if (!pack) return null;
    probes.set(pack.id, [...new Set([...(probes.get(pack.id) ?? []), randomNumberUpTo(pack.maxSeq)])]);
  }
  return probes;
}

async function seekUnused(db: D1Database, packs: readonly Pack[]): Promise<CheckedPuzzle | null> {
  const open = packs.filter((p) => p.maxSeq > 0);
  for (let tries = 0; tries < MAX_SEEKS && open.length > 0; tries++) {
    const pack = pickWeighted(open, (p) => p.maxSeq)!;
    const at = randomNumberUpTo(pack.maxSeq);
    const [from, before] = await db.batch<PuzzleRow>([db.prepare(SQL.unusedFrom).bind(pack.id, at), db.prepare(SQL.unusedBefore).bind(pack.id, at)]);
    const row = from!.results[0] ?? before!.results[0];
    if (!row) {
      // Every puzzle of this pack has been a Daily.
      open.splice(open.indexOf(pack), 1);
      continue;
    }
    const pick = checkPuzzle(row);
    if (isPlayable(pick)) return pick;
  }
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

async function dateRows(db: D1Database, dates: string[]): Promise<(PuzzleRow & { daily_date: string })[]> {
  return (await db.prepare(SQL.byDates(dates.length)).bind(...dates).all<PuzzleRow & { daily_date: string }>()).results;
}
