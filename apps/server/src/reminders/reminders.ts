// Streak reminders: "Your 6-day streak ends at midnight", a push 3–4 h before the player's local midnight, to
// players whose streak is still alive (they solved yesterday's Daily, in their own dates) and who haven't solved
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
// 3. "page": claims the next PAGE due players of one zone, in id order, from one range of players_streak_due_by_date,
//    marking them reminded in the same statement; queues them as "send" messages of PER_MESSAGE players and, if the
//    page was full, the next "page": 2 subrequests.
// 4. "send": reads its players again (skips anyone who solved, failed or opted out since) and pushes to each one's
//    SUBS_PER_PLAYER newest browsers: ≤ 8 pushes, so ≤ 1 + 8 + 8 (dead-subscription deletes) = 17 subrequests.
// Claiming before sending makes it at most once: a failed send is a missed reminder, never a second one.
import { HOUR_MS, chunk, dateDay, dayDate, msToMidnight, reminderText, wallClock, type PushMessage } from "@initle/core";
import { placeholders } from "../platform/sql";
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

/**
 * Claim one page of due players in `zone` after id `after`: their streak runs from the Daily of date ?2, they want reminders,
 * weren't reminded in the last ONCE_MS and have a browser to send to. Marked reminded as they're read.
 */
export const CLAIM = `UPDATE players SET streak_reminded_at = ?1
  WHERE id IN (SELECT q.id FROM players q INDEXED BY players_streak_due_by_date
                WHERE q.last_solved_date = ?2 AND q.time_zone = ?3 AND q.id > ?4
                  AND q.cur_streak >= 1 AND q.streak_reminders = 1 AND (q.streak_reminded_at IS NULL OR q.streak_reminded_at < ?5)
                  AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.player_id = q.id)
                ORDER BY q.id LIMIT ?6)
  RETURNING id`;

async function queue(env: Env, bodies: ReminderMessage[]): Promise<void> {
  if (bodies.length) await env.REMINDERS.sendBatch(bodies.map((body) => ({ body })));
}

/** Of `zones`, those where someone's streak runs from the Daily of date ?2: one index seek each, one query. */
export const ZONES_WITH_STREAKS = `SELECT j.value AS zone FROM json_each(?1) j
  WHERE EXISTS (SELECT 1 FROM players q INDEXED BY players_streak_due_by_date WHERE q.last_solved_date = ?2 AND q.time_zone = j.value)`;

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
  const puzzle = await db.prepare("SELECT daily_date FROM puzzles WHERE id = ?").bind(m.puzzleId).first<{ daily_date: string | null }>();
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
    const { results } = await env.DB.prepare(ZONES_WITH_STREAKS).bind(JSON.stringify(zones), yesterday).all<{ zone: string }>();
    for (const { zone } of results) pages.push({ type: "page", at: m.at, zone, date: yesterday, after: 0 });
  }
  await queue(env, pages);
}

/** "page": claim the next page of due players, queue them as "send" messages, and the next page if this one was full. */
async function claimPage(env: Env, m: Extract<ReminderMessage, { type: "page" }>, { page }: StepOptions): Promise<void> {
  const { results } = await env.DB.prepare(CLAIM).bind(m.at, m.date, m.zone, m.after, m.at - ONCE_MS, page).all<{ id: number }>();
  const ids = results.map((r) => r.id).sort((a, b) => a - b);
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

/** These players' newest SUBS_PER_PLAYER subscriptions, skipping anyone who solved, failed or opted out since the claim. */
async function stillDueSubscriptions(db: D1Database, players: number[], date: string): Promise<Map<number, Due[]>> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.cur_streak, s.endpoint, s.p256dh, s.auth FROM players p JOIN push_subscriptions s ON s.player_id = p.id
      WHERE p.id IN (${placeholders(players.length)}) AND p.last_solved_date = ? AND p.cur_streak >= 1 AND p.streak_reminders = 1
      ORDER BY p.id, s.updated_at DESC`,
    )
    .bind(...players, date)
    .all<Due>();
  const subsByPlayer = new Map<number, Due[]>();
  for (const r of results) {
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
