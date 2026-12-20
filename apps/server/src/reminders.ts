// Streak reminders (#91): "Your 6-day streak ends at midnight", a push 3–4 h before the player's local midnight, to
// players whose streak is still alive (they solved yesterday's Daily, in their own dates) and who haven't solved
// today's yet. At most once a day; opt-out in settings (players.streak_reminders).
//
// At scale (100k+ Daily players), in two steps so no single invocation does unbounded work:
// 1. The hourly Cron Trigger (queueReminders) finds the zones where it's now REMIND_HOUR, and for each one claims the
//    due players a page at a time (an index range, players_streak_due: yesterday's puzzle + zone, in id order),
//    marking them reminded in the same statement, then queues them in messages of PER_MESSAGE players. A few
//    queries and queue sends per page: India's whole hour (the biggest zone) is ~a hundred round trips.
// 2. The queue consumer (deliverReminders) sends the pushes: each batch is its own invocation with its own CPU and
//    subrequest budget, and Queues scales consumers out on a backlog. Players who solved meanwhile are skipped.
// Claiming before sending makes it at most once: a failed send is a missed reminder, never a second one.
import { dateDay, dayDate, msToMidnight, reminderText, wallClock } from "@initle/core";
import { type PushMessage, type Subscription, sendTo } from "./push";
import { allZones } from "./zones";

/** The local hour reminders go out in. The job runs at :00 UTC, so a zone is due once a day, 3–4 h before midnight. */
export const REMIND_HOUR = 20;
/** Players claimed per query. */
export const PAGE = 500;
/** Players per queue message: one D1 read (binds stay under 100) and their pushes per message. */
export const PER_MESSAGE = 50;
/** A reminder this recent blocks another: once a day, even when a DST change repeats the hour. */
export const ONCE_MS = 12 * 3_600_000;

/** One queue message: players in `zone` whose streak runs from the puzzle `puzzleId` (yesterday's Daily for them). */
export type ReminderMessage = { zone: string; puzzleId: string; players: number[] };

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

/** The Cron Trigger's half: claim every due player and queue them. Returns how many were queued. */
export async function queueReminders(env: Env, now = Date.now(), page = PAGE): Promise<number> {
  let queued = 0;
  for (const [date, zones] of dueZones(now)) {
    // Streaks alive today ran from yesterday's Daily (for these zones' date).
    const yesterday = await env.DB.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(dayDate(dateDay(date) - 1)).first<{ id: string }>();
    if (!yesterday) continue;
    for (const zone of zones) {
      for (let after = 0; ; ) {
        const { results } = await env.DB.prepare(CLAIM).bind(now, yesterday.id, zone, after, now - ONCE_MS, page).all<{ id: number }>();
        const ids = results.map((r) => r.id).sort((a, b) => a - b);
        if (ids.length === 0) break;
        const messages = [];
        for (let i = 0; i < ids.length; i += PER_MESSAGE) messages.push({ body: { zone, puzzleId: yesterday.id, players: ids.slice(i, i + PER_MESSAGE) } satisfies ReminderMessage });
        try {
          await env.REMINDERS.sendBatch(messages);
          queued += ids.length;
        } catch (e) {
          // Claimed but not queued: these players miss today's reminder (never get two). Go on with the rest.
          console.error(`Queueing ${ids.length} streak reminders in ${zone} failed:`, e);
        }
        if (ids.length < page) break;
        after = ids.at(-1)!;
      }
    }
  }
  if (queued) console.log(`Streak reminders queued: ${queued}`);
  return queued;
}

type Due = Subscription & { id: number; cur_streak: number };
type Send = (env: Env, subs: Subscription[], msg: PushMessage, ttlSec: number, urgency: "high" | "normal") => Promise<void>;

/**
 * The queue consumer's half: send each message's reminders. Read again first: a player who solved today's Daily
 * (their last solve moved on), failed it (streak 0) or turned reminders off since being queued gets nothing. A push
 * lives until the player's midnight (its TTL): after that, it would be about a streak already gone.
 */
export async function deliverReminders(env: Env, batch: MessageBatch<ReminderMessage>, send: Send = sendTo): Promise<void> {
  for (const m of batch.messages) {
    const { zone, puzzleId, players } = m.body;
    const ttlSec = msToMidnight(zone, Date.now()) / 1000;
    if (players.length === 0 || ttlSec < 60) {
      m.ack();
      continue;
    }
    try {
      const marks = players.map(() => "?").join(", ");
      const { results } = await env.DB.prepare(
        `SELECT p.id, p.cur_streak, s.endpoint, s.p256dh, s.auth FROM players p JOIN push_subscriptions s ON s.player_id = p.id
          WHERE p.id IN (${marks}) AND p.last_solved_puzzle_id = ? AND p.cur_streak >= 1 AND p.streak_reminders = 1`,
      )
        .bind(...players, puzzleId)
        .all<Due>();
      const byPlayer = new Map<number, Due[]>();
      for (const r of results) byPlayer.set(r.id, [...(byPlayer.get(r.id) ?? []), r]);
      await Promise.all(
        [...byPlayer.values()].map((subs) =>
          send(env, subs, { kind: "streak", tag: "streak", url: "/daily", title: reminderText(subs[0]!.cur_streak), body: "Play today's Daily to keep it going." }, ttlSec, "normal"),
        ),
      );
      m.ack();
    } catch (e) {
      console.error("Sending streak reminders failed:", e);
      m.retry();
    }
  }
}
