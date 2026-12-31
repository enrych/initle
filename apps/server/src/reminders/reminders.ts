// Streak reminders: "Your 6-day streak ends at midnight", a push 3–4 h before the player's local midnight, to every
// player whose streak is still alive (they played yesterday's Daily, in their own dates), who hasn't played today's
// yet and has a browser to send to. Turning notifications off is the opt-out. Once a day: each zone is due in one
// hourly run, and a queue retry of a message may rarely send one again (accepted, rather than a marker per player).
//
// Sized so every invocation fits the Workers Free limits too (10 ms CPU, 50 subrequests), however many players:
// the work is a chain of small queue messages, one per consumer invocation (max_batch_size 1), each doing a bounded
// amount (numbers below). Queues runs them in parallel on a backlog.
// 1. Cron (hourly, queueReminders): no zone math, no D1. It splits the zone list into "zones" messages: 1 send.
// 2. "zones" (ZONES_PER_MESSAGE zones): finds those where it's REMIND_HOUR now (one Intl formatter per zone,
//    ~0.05 ms each cold: ~2.5 ms), reads which of them have any streak from yesterday's Daily (≤ 2 reads), queues
//    one "page" per such zone: ≤ 3 subrequests.
// Queue operations (3 per message: write, read, delete) are the other Free limit (10k a day).
// 3. "page": reads the next PAGE due players of one zone after the last player id the message carries (its cursor), in
//    id order, from the games of yesterday's Daily (daily_games_daily_date, each page reading on from its cursor);
//    queues them as "send" messages of PER_MESSAGE players and, if the page was full, the next "page" from its last
//    id: 2 subrequests.
// 4. "send": reads its players again (skips anyone who played since) and pushes to each one's SUBS_PER_PLAYER newest
//    browsers: ≤ 8 pushes, so ≤ 1 + 8 + 8 (dead-subscription deletes) = 17 subrequests.
import { chunk, dateDay, dayDate, msToMidnight, reminderText, wallClock, type PushMessage } from "@initle/core";
import { and, asc, desc, eq, inArray, players, pushSubscriptions, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { type Subscription, sendTo } from "../push/push";
import { calendarNow } from "../platform/calendar";
import { logFailure } from "../platform/log";
import { allZones } from "../platform/time-zones";
import { streaksOf } from "../daily/streak";

/** The local hour reminders go out in. The job runs at :00 UTC, so a zone is due once a day, 3–4 h before midnight. */
export const REMIND_HOUR = 20;
/** Zones checked per "zones" message (~450 zones: ~9 messages an hour). */
export const ZONES_PER_MESSAGE = 50;
/** Players read per "page" message. */
export const PAGE = 40;
/** Players per "send" message. */
export const PER_MESSAGE = 4;
/** Browsers a reminder goes to per player (the newest): PER_MESSAGE × this = pushes per invocation. */
export const SUBS_PER_PLAYER = 2;
/** `at`: the cron run's time, which decides who is due. `after`: the last player id a page has read (0: none yet). */
export type ReminderMessage =
  | { type: "zones"; at: number; zones: string[] }
  | { type: "page"; at: number; zone: string; date: string; after: number }
  | { type: "send"; zone: string; date: string; players: number[] };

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

/** The player `player` (a column) started no Daily of the date after `date`: their streak still waits on today's. */
const hasNotPlayedAfter = (player: unknown, date: string) => sql`NOT EXISTS (SELECT 1 FROM daily_games t WHERE t.player_id = ${player} AND t.daily_date = ${dayDate(dateDay(date) + 1)})`;

/**
 * One page of due players in the page's zone after id `after`: they played the Daily of its date and not the next
 * one, and have a browser to send to.
 */
export const findDuePlayers = (orm: Database, m: Extract<ReminderMessage, { type: "page" }>, page: number) =>
  orm.all<{ id: number }>(sql`SELECT g.player_id AS id FROM daily_games g INDEXED BY daily_games_daily_date JOIN ${players} ON ${players.id} = g.player_id
    WHERE g.daily_date = ${m.date} AND g.player_id > ${m.after} AND ${players.time_zone} = ${m.zone} AND ${hasNotPlayedAfter(sql`g.player_id`, m.date)}
      AND EXISTS (SELECT 1 FROM ${pushSubscriptions} WHERE ${pushSubscriptions.player_id} = g.player_id)
    ORDER BY g.player_id LIMIT ${page}`);

async function queue(env: Env, bodies: ReminderMessage[]): Promise<void> {
  if (bodies.length) await env.REMINDERS.sendBatch(bodies.map((body) => ({ body })));
}

/** Of `zones`, those where someone played the Daily of `date`: one read of the date's games. */
export const zonesWithStreaks = (orm: Database, zones: readonly string[], date: string) =>
  orm.all<{ zone: string }>(sql`SELECT DISTINCT ${players.time_zone} AS zone FROM daily_games g INDEXED BY daily_games_daily_date JOIN ${players} ON ${players.id} = g.player_id
    WHERE g.daily_date = ${date} AND ${players.time_zone} IN (SELECT value FROM json_each(${JSON.stringify(zones)}))`);

/** The Cron Trigger's part: hand the zone list to the queue in chunks. */
export async function queueReminders(env: Env, now = Date.now()): Promise<void> {
  await queue(env, chunk([...allZones()], ZONES_PER_MESSAGE).map((zones): ReminderMessage => ({ type: "zones", at: now, zones })));
}

type Due = Subscription & { id: number; last_run: number };
type Send = (env: Env, subs: Subscription[], msg: PushMessage, ttlSec: number, urgency: "high" | "normal") => Promise<void>;
/** What a step may be given in place of the real thing (tests make the page small and catch the pushes). */
type StepOptions = { send: Send; page: number };
type Step<T extends ReminderMessage["type"]> = (env: Env, m: Extract<ReminderMessage, { type: T }>, options: StepOptions) => Promise<void>;

/** A push lives at least this long, or isn't sent. */
const MIN_TTL_SEC = 60;
const REMINDER_URL = "/daily";
const REMINDER_BODY = "Play today's Daily to keep it going.";

const STEPS: { [T in ReminderMessage["type"]]: Step<T> } = { zones: queuePages, page: queuePage, send: sendReminders };

/** One message's step (see the top of this file). */
export async function handleReminder(env: Env, m: ReminderMessage, send: Send = sendTo, page = PAGE): Promise<void> {
  const step = STEPS[m.type] as Step<ReminderMessage["type"]>;
  await step(env, m as never, { send, page });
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

/** "page": read the next page of due players, queue them as "send" messages, and the next page if this one was full. */
async function queuePage(env: Env, m: Extract<ReminderMessage, { type: "page" }>, { page }: StepOptions): Promise<void> {
  const ids = (await findDuePlayers(database(env.DB), m, page)).map((r) => r.id);
  const next = chunk(ids, PER_MESSAGE).map((players): ReminderMessage => ({ type: "send", zone: m.zone, date: m.date, players }));
  if (ids.length === page) next.push({ ...m, after: ids.at(-1)! });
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
      send(env, subs, { kind: "streak", tag: "streak", url: REMINDER_URL, title: reminderText(subs[0]!.last_run), body: REMINDER_BODY }, ttlSec, "normal"),
    ),
  );
}

/** These players' newest SUBS_PER_PLAYER subscriptions, skipping anyone who played since their page was read. */
async function stillDueSubscriptions(db: D1Database, playerIds: number[], date: string): Promise<Map<number, Due[]>> {
  const streaks = sql.raw("streaks");
  const rows = await database(db)
    .select({ id: players.id, last_run: sql<number>`${streaks}.last_run`.as("last_run"), endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(players)
    .innerJoin(pushSubscriptions, eq(pushSubscriptions.player_id, players.id))
    .innerJoin(sql`${streaksOf(sql`(SELECT value FROM json_each(${JSON.stringify(playerIds)}))`)} ${streaks}`, sql`${streaks}.player_id = ${players.id}`)
    .where(and(inArray(players.id, playerIds), sql`${streaks}.last_daily_date = ${date}`, hasNotPlayedAfter(players.id, date)))
    .orderBy(asc(players.id), desc(pushSubscriptions.updated_at));
  const subsByPlayer = new Map<number, Due[]>();
  for (const r of rows) {
    const subs = subsByPlayer.get(r.id) ?? [];
    if (subs.length < SUBS_PER_PLAYER) subsByPlayer.set(r.id, [...subs, r]);
  }
  return subsByPlayer;
}

/** The queue consumer: one step per message; a failed step is retried. */
export async function deliverReminders(env: Env, batch: MessageBatch<ReminderMessage>, send: Send = sendTo): Promise<void> {
  for (const m of batch.messages) {
    try {
      await handleReminder(env, m.body, send);
      m.ack();
    } catch (e) {
      logFailure(`Streak reminders (${m.body.type}) failed`, e);
      m.retry();
    }
  }
}
