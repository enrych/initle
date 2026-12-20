// Puzzle content (#31): packs and puzzles live in D1 (migrations/0008-0010) and are edited in the D1 console. Each
// isolate (Worker or Room) keeps a copy in memory and reloads it when `content_version` (bumped by triggers on any
// change) moves: one one-row read every CHECK_MS instead of reading every puzzle. Puzzles are checked on load:
// a bad one stays out of Solo, rooms and new Dailies (logged), but a scheduled Daily is always served.
import { type Item, type PackSummary, dayDate, dayNumber, puzzleProblems } from "@initle/core";

export type Pack = { id: string; name: string; category: string; description: string };

export type Content = {
  version: number;
  /** In picker order. */
  packs: Pack[];
  /** Every puzzle, checked or not: what a saved game, a race pool or a scheduled Daily names. */
  byId: Map<string, Item>;
  /** Each pack's puzzles that passed the checks: what Solo, rooms and new Dailies draw from. */
  playable: Map<string, Item[]>;
  /** The Daily schedule: UTC date ('YYYY-MM-DD') → puzzle id. */
  daily: Map<string, string>;
};

/** How stale an isolate's copy may get: a console edit shows within this long. */
export const CHECK_MS = 30_000;
/** Below this many unused playable puzzles, picking a Daily warns: time to add puzzles. */
export const LOW_UNUSED = 60;
/** Dates the scheduled job keeps picked: today (UTC) and the next 2, so even UTC+14 has its tomorrow. */
const AHEAD_DAYS = 2;

let current: { content: Content; checkedAt: number } | null = null;
let inFlight: Promise<Content> | null = null;

/** Tests only: forget the copy in memory, so each test loads the content it set up (test storage can be reset under it). */
export const testHooks = {
  forget() {
    current = null;
  },
};

type PuzzleRow = { id: string; pack_id: string; answer: string; hint: string; aliases: string; daily_date: string | null };

async function load(db: D1Database): Promise<Content> {
  // One batch is one transaction: the version matches the rows.
  const [version, packs, puzzles] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT version FROM content_version"),
    db.prepare("SELECT id, name, category, description FROM packs ORDER BY sort_order"),
    db.prepare(
      `SELECT p.id, p.pack_id, p.answer, p.hint, p.aliases, p.daily_date FROM puzzles p JOIN packs k ON k.id = p.pack_id
       ORDER BY k.sort_order, CAST(substr(p.id, length(p.pack_id) + 2) AS INTEGER)`,
    ),
  ]);
  const rows = puzzles!.results as PuzzleRow[];
  const badAliases = new Set<string>();
  const items = rows.map((r): Item => {
    let aliases: unknown = null;
    try {
      aliases = JSON.parse(r.aliases);
    } catch {}
    const ok = Array.isArray(aliases) && aliases.every((a) => typeof a === "string" && a.trim() !== "");
    if (!ok) badAliases.add(r.id);
    return { id: r.id, pack: r.pack_id, text: r.answer, hint: r.hint, aliases: ok ? (aliases as string[]) : [] };
  });
  const problems = puzzleProblems(items);
  for (const id of badAliases) if (!problems.has(id)) problems.set(id, "aliases must be a JSON list of answers");
  for (const [id, problem] of problems) console.warn(`Puzzle ${id} left out of play: ${problem}`);

  const playable = new Map<string, Item[]>();
  for (const item of items) if (!problems.has(item.id)) playable.set(item.pack, [...(playable.get(item.pack) ?? []), item]);
  return {
    version: (version!.results[0] as { version: number }).version,
    packs: packs!.results as Pack[],
    byId: new Map(items.map((i) => [i.id, i])),
    playable,
    daily: new Map(rows.filter((r) => r.daily_date).map((r) => [r.daily_date!, r.id])),
  };
}

async function refresh(db: D1Database, now: number): Promise<Content> {
  try {
    if (current) {
      const row = await db.prepare("SELECT version FROM content_version").first<{ version: number }>();
      if (row?.version === current.content.version) {
        current.checkedAt = now;
        return current.content;
      }
    }
    current = { content: await load(db), checkedAt: now };
    return current.content;
  } catch (e) {
    // D1 trouble: keep playing on the copy in memory, and try again after CHECK_MS.
    if (!current) throw e;
    console.error("Content refresh failed; serving the copy in memory", e);
    current.checkedAt = now;
    return current.content;
  }
}

/** Keeps a background check alive after the response (ExecutionContext / DurableObjectState waitUntil). */
export type WaitUntil = (p: Promise<unknown>) => void;

/**
 * The current content. Once the copy is older than CHECK_MS, the version check runs in the background
 * (`waitUntil`), so no request waits for it; without `waitUntil`, or with `fresh` (check now), the caller waits.
 */
export function getContent(db: D1Database, opts: { fresh?: boolean; waitUntil?: WaitUntil } = {}): Promise<Content> {
  const now = Date.now();
  if (current && !opts.fresh && now - current.checkedAt < CHECK_MS) return Promise.resolve(current.content);
  inFlight ??= refresh(db, now).finally(() => (inFlight = null));
  if (current && !opts.fresh && opts.waitUntil) {
    opts.waitUntil(inFlight);
    return Promise.resolve(current.content);
  }
  return inFlight;
}

export const packName = (c: Content, id: string) => c.packs.find((p) => p.id === id)?.name ?? id;

/** /api/packs: built-in packs with their playable puzzle counts (`region` is the category; the wire name stays). */
export function packSummaries(c: Content): PackSummary[] {
  return c.packs.map((p) => ({ id: p.id, name: p.name, region: p.category, description: p.description, count: c.playable.get(p.id)?.length ?? 0 }));
}

/** Playable puzzles of these packs, or null if one of them doesn't exist. */
export function packItems(c: Content, ids: string[]): Item[] | null {
  if (!ids.every((id) => c.packs.some((p) => p.id === id))) return null;
  return ids.flatMap((id) => c.playable.get(id) ?? []);
}

/** Unused playable puzzles, warned about when few are left. */
function unusedPuzzles(c: Content): Item[] {
  const used = new Set(c.daily.values());
  const unused = [...c.playable.values()].flat().filter((i) => !used.has(i.id));
  if (unused.length < LOW_UNUSED) console.warn(`Only ${unused.length} unused puzzles left for the Daily: add more`);
  return unused;
}

/**
 * Schedule a random unused puzzle as the Daily of `date`, unless one already is. UNIQUE daily_date and the guarded
 * UPDATE make it one winner: a second picker (another isolate, the job and a request) gets the first one's puzzle.
 * Null: no unused puzzle is left.
 */
export async function pickDaily(db: D1Database, date: string, c: Content): Promise<string | null> {
  const unused = unusedPuzzles(c);
  while (unused.length > 0) {
    const [pick] = unused.splice(crypto.getRandomValues(new Uint32Array(1))[0]! % unused.length, 1);
    try {
      const res = await db
        .prepare("UPDATE puzzles SET daily_date = ?1 WHERE id = ?2 AND daily_date IS NULL AND NOT EXISTS (SELECT 1 FROM puzzles WHERE daily_date = ?1)")
        .bind(date, pick!.id)
        .run();
      if (res.meta.changes === 1) {
        c.daily.set(date, pick!.id);
        return pick!.id;
      }
    } catch (e) {
      if (!/UNIQUE|daily_date is taken/.test(String(e))) throw e;
    }
    // Lost: either the date has its puzzle now (take it), or this puzzle was used meanwhile (try another).
    const winner = await db.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(date).first<{ id: string }>();
    if (winner) {
      c.daily.set(date, winner.id);
      return winner.id;
    }
  }
  console.error(`No unused puzzle left for the Daily of ${date}: add puzzles. Repeating the Daily of a year before`);
  return null;
}

/** Days between a Daily and its repeat when no unused puzzle is left: nothing repeats within a year. */
export const REPEAT_DAYS = 365;

/** Out of unused puzzles: the Daily `date` repeats is the one of REPEAT_DAYS before (itself perhaps a repeat). */
function repeatOf(c: Content, date: string): string | undefined {
  for (let day = dayNumber(Date.parse(date)) - REPEAT_DAYS; day >= 1; day -= REPEAT_DAYS) {
    const id = c.daily.get(dayDate(day));
    if (id) return id;
  }
}

/**
 * The Daily of a calendar date (for now the UTC date; #91 passes the player's local one). Requests only read: the
 * scheduled job picks ahead. Not picked (the job failed): picked now, with an error logged so the alert fires.
 * No unused puzzle left: the Daily of a year before, served again (not stored), so the Daily never goes down.
 */
export async function dailyPuzzle(db: D1Database, date: string, waitUntil?: WaitUntil): Promise<{ item: Item; packName: string }> {
  let c = await getContent(db, { waitUntil });
  let id = c.daily.get(date);
  if (!id) {
    c = await getContent(db, { fresh: true });
    id = c.daily.get(date);
  }
  if (!id) {
    console.error(`The Daily of ${date} wasn't picked ahead (did the scheduled job fail?): picking it now`);
    id = (await pickDaily(db, date, c)) ?? repeatOf(c, date);
    if (!id) throw new Error(`No puzzle for the Daily of ${date}`);
  }
  const item = c.byId.get(id);
  if (!item) throw new Error(`The Daily of ${date} names puzzle ${id}, which isn't loaded`);
  return { item, packName: packName(c, item.pack) };
}

/** The scheduled job (wrangler.jsonc triggers): keep today's Daily and the next AHEAD_DAYS dates picked. */
export async function pickAhead(db: D1Database, now = Date.now()): Promise<void> {
  const c = await getContent(db, { fresh: true });
  const today = dayNumber(now);
  for (let day = today; day <= today + AHEAD_DAYS; day++) {
    const date = dayDate(day);
    if (!c.daily.has(date)) console.log(`Daily of ${date}: ${(await pickDaily(db, date, c)) ?? "none left, repeats a year-old one"}`);
  }
  unusedPuzzles(c);
}
