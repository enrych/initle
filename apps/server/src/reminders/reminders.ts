// Streak reminders: "Your 6-day streak ends at midnight", a push 3–4 h before the player's local midnight, to
// players whose streak is still alive (they played yesterday's Daily, in their own dates) and who haven't played
// today's yet. At most once a day; opt-out in settings (players.streak_reminders).
//
// Sized so every invocation fits the Workers Free limits too (10 ms CPU, 50 subrequests), however many players:
// the work is a chain of small queue messages, one per consumer invocation (max_batch_size 1), each doing a bounded
// amount (numbers below). Queues runs them in parallel on a backlog.
// 1. Cron (hourly, queueReminders): no zone math, no D1. It splits the zone list into "zones" messages: 1 send.
// 2. "zones" (ZONES_PER_MESSAGE zones): finds those where it's REMIND_HOUR now (one Intl formatter per zone,
//    ~0.05 ms each cold: ~2.5 ms), reads yesterday's puzzle for their date and which of them have any streak from
//    it (≤ 2 + 2 reads), queues one "page" per such zone: ≤ 5 subrequests.
// Queue operations (3 per message: write, read, delete) are the other Free limit (10k a day).
// 3. "page": claims the next PAGE due players of one zone, in id order, from one range of players_streak_due_by_last_played,
//    marking them reminded in the same statement; queues them as "send" messages of PER_MESSAGE players and, if the
//    page was full, the next "page": 2 subrequests.
// 4. "send": reads its players again (skips anyone who played or opted out since) and pushes to each one's
//    SUBS_PER_PLAYER newest browsers: ≤ 8 pushes, so ≤ 1 + 8 + 8 (dead-subscription deletes) = 17 subrequests.
// Claiming before sending makes it at most once: a failed send is a missed reminder, never a second one.
import { HOUR_MS, chunk, dateDay, dayDate, msToMidnight, reminderText, wallClock, type PushMessage } from "@initle/core";
import { alias, and, asc, desc, eq, gte, inArray, players, pushSubscriptions, puzzles, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { type Subscription, sendTo } from "../push/push";
import { calendarNow } from "../platform/calendar";
import { allZones } from "../platform/time-zones";

/** The local hour reminders go out in. The job runs at :00 UTC, so a zone is due once a day, 3–4 h before midnight. */
export const REMIND_HOUR = 20;
/** Zones checked per "zones" message (~450 zones: ~9 messages an hour). */
export const ZONES_PER_MESSAGE = 50;
/** Players claimed per "page" message. */
export const PAGE = 40;
/** Players per "send" message. */
export const PER_MESSAGE = 4;
/** Browsers a reminder goes to per player (the newest): PER_MESSAGE × this = pushes per invocation. */
export const SUBS_PER_PLAYER = 2;
/** A reminder this recent blocks another: once a day, even when a DST change repeats the hour. */
export const ONCE_MS = 12 * HOUR_MS;

/** `at`: the cron run's time, which decides who is due. */
export type ReminderMessage =
  | { type: "zones"; at: number; zones: string[] }
  | { type: "page"; at: number; zone: string; date: string; after: number }
  | { type: "send"; zone: string; date: string; players: number[] };

/** As the previous Worker queued them: the streak named by yesterday's puzzle, not its date. Read until they drain. */
type QueuedByPreviousWorker = { type: "page" | "send"; puzzleId: string; date?: undefined };

/** The zones where it's REMIND_HOUR at `now`, by their local date (a 1-hour band of offsets shares one date). */
export function dueZones(now: number, zones: Iterable<string> = allZones()): Map<string, string[]> {
  const due = new Map<string, string[]>();
  for (const zone of zones) {
    const wall = wallClock(zone, now);
    if (wall?.hour !== REMIND_HOUR) continue;
    due.set(wall.date, [...(due.get(wall.date) ?? []), zone]);
  }
  return due;
}

/** Players as the due-player queries name them; they seek players_streak_due_by_last_played by name (INDEXED BY, in `sql`). */
const due = alias(players, "q");

/**
 * Claim one page of due players in the page's zone after id `after`: their streak runs from the Daily of its date,
 * they want reminders, weren't reminded in the last ONCE_MS and have a browser to send to. Marked reminded as they're read.
 */
export const claimDuePlayers = (orm: Database, m: Extract<ReminderMessage, { type: "page" }>, page: number) =>
  orm
    .update(players)
    .set({ streak_reminded_at: m.at })
    .where(
      inArray(
        players.id,
        sql`(SELECT ${due.id} FROM ${players} ${due} INDEXED BY players_streak_due_by_last_played
              WHERE ${due.last_played_date} = ${m.date} AND ${due.time_zone} = ${m.zone} AND ${due.id} > ${m.after}
                AND ${due.cur_streak} >= 1 AND ${due.streak_reminders} = 1 AND (${due.streak_reminded_at} IS NULL OR ${due.streak_reminded_at} < ${m.at - ONCE_MS})
                AND EXISTS (SELECT 1 FROM ${pushSubscriptions} WHERE ${pushSubscriptions.player_id} = ${due.id})
              ORDER BY ${due.id} LIMIT ${page})`,
      ),
    )
    .returning({ id: players.id });

async function queue(env: Env, bodies: ReminderMessage[]): Promise<void> {
  if (bodies.length) await env.REMINDERS.sendBatch(bodies.map((body) => ({ body })));
}

/** Of `zones`, those where someone's streak runs from the Daily of `date`: one index seek each, one query. */
export const zonesWithStreaks = (orm: Database, zones: readonly string[], date: string) =>
  orm.all<{ zone: string }>(sql`SELECT j.value AS zone FROM json_each(${JSON.stringify(zones)}) j
    WHERE EXISTS (SELECT 1 FROM ${players} ${due} INDEXED BY players_streak_due_by_last_played WHERE ${due.last_played_date} = ${date} AND ${due.time_zone} = j.value)`);

/** The Cron Trigger's part: hand the zone list to the queue in chunks. */
export async function queueReminders(env: Env, now = Date.now()): Promise<void> {
  await queue(env, chunk([...allZones()], ZONES_PER_MESSAGE).map((zones): ReminderMessage => ({ type: "zones", at: now, zones })));
}

type Due = Subscription & { id: number; cur_streak: number };
type Send = (env: Env, subs: Subscription[], msg: PushMessage, ttlSec: number, urgency: "high" | "normal") => Promise<void>;
/** What a step may be given in place of the real thing (tests make the page small and catch the pushes). */
type StepOptions = { send: Send; page: number };
type Step<T extends ReminderMessage["type"]> = (env: Env, m: Extract<ReminderMessage, { type: T }>, options: StepOptions) => Promise<void>;

/** A push lives at least this long, or isn't sent. */
const MIN_TTL_SEC = 60;
const REMINDER_URL = "/daily";
const REMINDER_BODY = "Play today's Daily to keep it going.";

const STEPS: { [T in ReminderMessage["type"]]: Step<T> } = { zones: queuePages, page: claimPage, send: sendReminders };

/** One message's step (see the top of this file). */
export async function handleReminder(env: Env, queued: ReminderMessage | QueuedByPreviousWorker, send: Send = sendTo, page = PAGE): Promise<void> {
  const m = await withDate(env.DB, queued);
  if (!m) return;
  const step = STEPS[m.type] as Step<ReminderMessage["type"]>;
  await step(env, m as never, { send, page });
}

/** A message the previous Worker queued, with its puzzle's date; null when that puzzle is gone. */
async function withDate(db: D1Database, m: ReminderMessage | QueuedByPreviousWorker): Promise<ReminderMessage | null> {
  if (!("puzzleId" in m) || m.date !== undefined) return m as ReminderMessage;
  const puzzle = await database(db).select({ daily_date: puzzles.daily_date }).from(puzzles).where(eq(puzzles.id, m.puzzleId)).get();
  if (!puzzle?.daily_date) return null;
  const { puzzleId: _, ...rest } = m as QueuedByPreviousWorker & Record<string, unknown>;
  return { ...rest, date: puzzle.daily_date } as ReminderMessage;
}

/** "zones": queue one "page" per due zone where someone's streak runs from yesterday's Daily (for its date). */
async function queuePages(env: Env, m: Extract<ReminderMessage, { type: "zones" }>): Promise<void> {
  const pages: ReminderMessage[] = [];
  for (const [date, zones] of dueZones(m.at, m.zones)) {
    const yesterday = dayDate(dateDay(date) - 1);
    // Only zones with someone to remind get a "page" message: queue operations are the scarce resource.
    for (const { zone } of await zonesWithStreaks(database(env.DB), zones, yesterday)) pages.push({ type: "page", at: m.at, zone, date: yesterday, after: 0 });
  }
  await queue(env, pages);
}

/** "page": claim the next page of due players, queue them as "send" messages, and the next page if this one was full. */
async function claimPage(env: Env, m: Extract<ReminderMessage, { type: "page" }>, { page }: StepOptions): Promise<void> {
  const claimed = await claimDuePlayers(database(env.DB), m, page);
  const ids = claimed.map((r) => r.id).sort((a, b) => a - b);
  const next = chunk(ids, PER_MESSAGE).map((players): ReminderMessage => ({ type: "send", zone: m.zone, date: m.date, players }));
  if (ids.length === page) next.push({ ...m, after: ids.at(-1)! });
  // Claimed but not queued (this throws): these players miss today's reminder, never get two.
  await queue(env, next);
}

/** "send": push to each still-due player's newest browsers. */
async function sendReminders(env: Env, m: Extract<ReminderMessage, { type: "send" }>, { send }: StepOptions): Promise<void> {
  // A push lives until the player's midnight (its TTL): after that it would be about a streak already gone.
  const ttlSec = msToMidnight(m.zone, calendarNow()) / 1000;
  if (m.players.length === 0 || ttlSec < MIN_TTL_SEC) return;
  const subsByPlayer = await stillDueSubscriptions(env.DB, m.players, m.date);
  await Promise.all(
    [...subsByPlayer.values()].map((subs) =>
      send(env, subs, { kind: "streak", tag: "streak", url: REMINDER_URL, title: reminderText(subs[0]!.cur_streak), body: REMINDER_BODY }, ttlSec, "normal"),
    ),
  );
}

/** These players' newest SUBS_PER_PLAYER subscriptions, skipping anyone who played or opted out since the claim. */
async function stillDueSubscriptions(db: D1Database, playerIds: number[], date: string): Promise<Map<number, Due[]>> {
  const rows = await database(db)
    .select({ id: players.id, cur_streak: players.cur_streak, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(players)
    .innerJoin(pushSubscriptions, eq(pushSubscriptions.player_id, players.id))
    .where(and(inArray(players.id, playerIds), eq(players.last_played_date, date), gte(players.cur_streak, 1), eq(players.streak_reminders, 1)))
    .orderBy(asc(players.id), desc(pushSubscriptions.updated_at));
  const subsByPlayer = new Map<number, Due[]>();
  for (const r of rows) {
    const subs = subsByPlayer.get(r.id) ?? [];
    if (subs.length < SUBS_PER_PLAYER) subsByPlayer.set(r.id, [...subs, r]);
  }
  return subsByPlayer;
}

/** The queue consumer: one step per message; a failed step is retried (claims already made stay claimed). */
export async function deliverReminders(env: Env, batch: MessageBatch<ReminderMessage>, send: Send = sendTo): Promise<void> {
  for (const m of batch.messages) {
    try {
      await handleReminder(env, m.body, send);
      m.ack();
    } catch (e) {
      console.error(`Streak reminders (${m.body.type}) failed:`, e);
      m.retry();
    }
  }
}
