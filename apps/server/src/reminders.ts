// Streak reminders (#91): "Your 6-day streak ends at midnight", a push 3–4 h before the player's local midnight, to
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
// Queue operations (3 per message: write, read, delete) are the other Free limit (10k/day): see the PR for the math.
// 3. "page": claims the next PAGE due players of one zone, in id order, from one range of players_streak_due,
//    marking them reminded in the same statement; queues them as "send" messages of PER_MESSAGE players and, if the
//    page was full, the next "page": 2 subrequests.
// 4. "send": reads its players again (skips anyone who solved, failed or opted out since) and pushes to each one's
//    SUBS_PER_PLAYER newest browsers: ≤ 8 pushes, so ≤ 1 + 8 + 8 (dead-subscription deletes) = 17 subrequests.
// Claiming before sending makes it at most once: a failed send is a missed reminder, never a second one.
import { dateDay, dayDate, msToMidnight, reminderText, wallClock } from "@initle/core";
import { type PushMessage, type Subscription, sendTo } from "./push";
import { allZones } from "./zones";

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
export const ONCE_MS = 12 * 3_600_000;

/** `at`: the cron run's time, which decides who is due. */
export type ReminderMessage =
  | { type: "zones"; at: number; zones: string[] }
  | { type: "page"; at: number; zone: string; puzzleId: string; after: number }
  | { type: "send"; zone: string; puzzleId: string; players: number[] };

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
 * Claim one page of due players in `zone` after id `after`: their streak runs from `puzzleId`, they want reminders,
 * weren't reminded in the last ONCE_MS and have a browser to send to. Marked reminded as they're read.
 */
export const CLAIM = `UPDATE players SET streak_reminded_at = ?1
  WHERE id IN (SELECT q.id FROM players q INDEXED BY players_streak_due
                WHERE q.last_solved_puzzle_id = ?2 AND q.time_zone = ?3 AND q.id > ?4
                  AND q.cur_streak >= 1 AND q.streak_reminders = 1 AND (q.streak_reminded_at IS NULL OR q.streak_reminded_at < ?5)
                  AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.player_id = q.id)
                ORDER BY q.id LIMIT ?6)
  RETURNING id`;

async function queue(env: Env, bodies: ReminderMessage[]): Promise<void> {
  if (bodies.length) await env.REMINDERS.sendBatch(bodies.map((body) => ({ body })));
}

/** Of `zones`, those where someone's streak runs from `puzzleId`: one index seek each, one query. */
export const ZONES_WITH_STREAKS = `SELECT j.value AS zone FROM json_each(?1) j
  WHERE EXISTS (SELECT 1 FROM players q INDEXED BY players_streak_due WHERE q.last_solved_puzzle_id = ?2 AND q.time_zone = j.value)`;

/** The Cron Trigger's part: hand the zone list to the queue in chunks. */
export async function queueReminders(env: Env, now = Date.now()): Promise<void> {
  const zones = [...allZones()];
  const bodies: ReminderMessage[] = [];
  for (let i = 0; i < zones.length; i += ZONES_PER_MESSAGE) bodies.push({ type: "zones", at: now, zones: zones.slice(i, i + ZONES_PER_MESSAGE) });
  await queue(env, bodies);
}

type Due = Subscription & { id: number; cur_streak: number };
type Send = (env: Env, subs: Subscription[], msg: PushMessage, ttlSec: number, urgency: "high" | "normal") => Promise<void>;

/** One message's step (see the top of this file). `page`: players per claim (tests make it small). */
export async function handleReminder(env: Env, m: ReminderMessage, send: Send = sendTo, page = PAGE): Promise<void> {
  if (m.type === "zones") {
    const pages: ReminderMessage[] = [];
    for (const [date, zones] of dueZones(m.at, m.zones)) {
      // Streaks alive today ran from yesterday's Daily (for these zones' date).
      const yesterday = await env.DB.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(dayDate(dateDay(date) - 1)).first<{ id: string }>();
      if (!yesterday) continue;
      // Only zones with someone to remind get a "page" message: queue operations are the scarce resource.
      const { results } = await env.DB.prepare(ZONES_WITH_STREAKS).bind(JSON.stringify(zones), yesterday.id).all<{ zone: string }>();
      for (const { zone } of results) pages.push({ type: "page", at: m.at, zone, puzzleId: yesterday.id, after: 0 });
    }
    return queue(env, pages);
  }

  if (m.type === "page") {
    const { results } = await env.DB.prepare(CLAIM).bind(m.at, m.puzzleId, m.zone, m.after, m.at - ONCE_MS, page).all<{ id: number }>();
    const ids = results.map((r) => r.id).sort((a, b) => a - b);
    const next: ReminderMessage[] = [];
    for (let i = 0; i < ids.length; i += PER_MESSAGE) next.push({ type: "send", zone: m.zone, puzzleId: m.puzzleId, players: ids.slice(i, i + PER_MESSAGE) });
    if (ids.length === page) next.push({ ...m, after: ids.at(-1)! });
    // Claimed but not queued (this throws): these players miss today's reminder, never get two.
    return queue(env, next);
  }

  // A push lives until the player's midnight (its TTL): after that it would be about a streak already gone.
  const ttlSec = msToMidnight(m.zone, Date.now()) / 1000;
  if (m.players.length === 0 || ttlSec < 60) return;
  const marks = m.players.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.cur_streak, s.endpoint, s.p256dh, s.auth FROM players p JOIN push_subscriptions s ON s.player_id = p.id
      WHERE p.id IN (${marks}) AND p.last_solved_puzzle_id = ? AND p.cur_streak >= 1 AND p.streak_reminders = 1
      ORDER BY p.id, s.updated_at DESC`,
  )
    .bind(...m.players, m.puzzleId)
    .all<Due>();
  const byPlayer = new Map<number, Due[]>();
  for (const r of results) {
    const subs = byPlayer.get(r.id) ?? [];
    if (subs.length < SUBS_PER_PLAYER) byPlayer.set(r.id, [...subs, r]);
  }
  await Promise.all(
    [...byPlayer.values()].map((subs) =>
      send(env, subs, { kind: "streak", tag: "streak", url: "/daily", title: reminderText(subs[0]!.cur_streak), body: "Play today's Daily to keep it going." }, ttlSec, "normal"),
    ),
  );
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
