// Streak reminders (#91): who is due, once a day, and what is sent, through the whole chain of queue messages.
import { dateDay, type PushMessage } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { allZones, validZone } from "../src/platform/time-zones";
import type { Subscription } from "../src/push/push";
import { claimDuePlayers, deliverReminders, dueZones, handleReminder, ONCE_MS, PER_MESSAGE, queueReminders, type ReminderMessage, SUBS_PER_PLAYER, ZONES_PER_MESSAGE, zonesWithStreaks } from "../src/reminders/reminders";
import { dailyItem, db, explain, makePlayer, orm, sqlOf } from "./helpers";

const INDIA = validZone("Asia/Kolkata")!;
const H = 3_600_000;

/** A player in `zone` whose streak of `streak` last solved the Daily of `lastSolved`, with `subs` push subscriptions. */
async function streaker(zone: string, streak: number, lastSolved: string, opts: { subs?: number; reminders?: boolean } = {}) {
  const { player } = await makePlayer();
  const puzzle = (await dailyItem(dateDay(lastSolved))).id;
  await db
    .prepare("UPDATE players SET time_zone = ?, cur_streak = ?, best_streak = ?, last_solved_puzzle_id = ?, streak_reminders = ? WHERE id = ?")
    .bind(zone, streak, streak, puzzle, opts.reminders === false ? 0 : 1, player.id)
    .run();
  for (let i = 0; i < (opts.subs ?? 1); i++) {
    await db.prepare("INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, updated_at) VALUES (?, ?, 'k', 'a', ?)").bind(`https://fcm.googleapis.com/${player.account_id}/${i}`, player.id, i).run();
  }
  return player.id;
}

type Sent = { subs: Subscription[]; msg: PushMessage; ttl: number };

/**
 * The cron run at `now`, then every message it leads to, one per consumer invocation as in production (stand-in
 * queue, stand-in push sender). Returns the messages handled and the pushes sent.
 */
async function run(now: number, page?: number) {
  const pending: ReminderMessage[] = [];
  const handled: ReminderMessage[] = [];
  const sent: Sent[] = [];
  const REMINDERS = { sendBatch: async (msgs: { body: ReminderMessage }[]) => void pending.push(...msgs.map((m) => m.body)) };
  const e = { ...env, REMINDERS } as unknown as Env;
  const send = async (_env: Env, subs: Subscription[], msg: PushMessage, ttl: number) => void sent.push({ subs, msg, ttl });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  await queueReminders(e, now);
  for (let m = pending.shift(); m; m = pending.shift()) {
    handled.push(m);
    await handleReminder(e, m, send, page);
  }
  vi.useRealTimers();
  const sends = handled.filter((m) => m.type === "send");
  return { handled, sent, sends, players: sends.flatMap((m) => m.players).sort((a, b) => a - b) };
}

describe("dueZones", () => {
  it("is the zones where it's 20:00–20:59 now, 3–4 h before their midnight", () => {
    const at15 = dueZones(Date.parse("2027-06-10T15:00:00Z"));
    expect(at15.get("2027-06-10")).toContain(INDIA); // 20:30 IST
    expect([...at15.values()].flat()).not.toContain("UTC");
    expect(dueZones(Date.parse("2027-06-10T20:00:00Z")).get("2027-06-10")).toContain("UTC");
    // Every zone is due exactly once in a day of hourly runs (a non-DST day for every zone listed here).
    const runs = Array.from({ length: 24 }, (_, h) => dueZones(Date.parse("2027-01-20T00:00:00Z") + h * H));
    for (const zone of ["UTC", INDIA, validZone("Asia/Kathmandu")!, "America/New_York", "Pacific/Kiritimati", "Etc/GMT+12"]) {
      expect(runs.filter((r) => [...r.values()].flat().includes(zone)).length, zone).toBe(1);
    }
  });
});

describe("streak reminders", () => {
  const now = Date.parse("2027-06-10T15:00:00Z"); // 20:30 in India on the 10th

  it("go only to players whose streak runs from yesterday, who haven't played today, want them and can get a push", async () => {
    const due = await streaker(INDIA, 6, "2027-06-09");
    await streaker(INDIA, 6, "2027-06-09", { subs: 0 }); // notifications not allowed
    const playedToday = await streaker(INDIA, 6, "2027-06-10"); // already solved today
    await streaker(INDIA, 6, "2027-06-08"); // streak already broken
    await streaker(INDIA, 6, "2027-06-09", { reminders: false }); // opted out
    await streaker("America/New_York", 6, "2027-06-09"); // not evening there
    const failedToday = await streaker(INDIA, 6, "2027-06-09");
    await db.prepare("UPDATE players SET cur_streak = 0 WHERE id = ?").bind(failedToday).run(); // failed today's Daily

    const first = await run(now);
    expect(first.players).toEqual([due]);
    expect(first.sent).toHaveLength(1);
    expect(first.sent[0]!.msg).toMatchObject({ kind: "streak", title: "Your 6-day streak ends at midnight", url: "/daily" });
    expect(first.sent[0]!.ttl).toBe(3.5 * 3600); // until midnight IST
    // Once a day: the same hour again (a re-run, a DST repeat) and the next hour send nothing.
    expect((await run(now)).sent).toEqual([]);
    expect((await run(now + H)).sent).toEqual([]);
    // The next day (solved the 10th, not yet the 11th) it goes out again, and to who had played on the 10th.
    await db.prepare("UPDATE players SET last_solved_puzzle_id = ?, cur_streak = 7 WHERE id = ?").bind((await dailyItem(dateDay("2027-06-10"))).id, due).run();
    expect((await run(now + 24 * H)).players).toEqual([due, playedToday]);
    expect(ONCE_MS).toBeLessThan(23 * H); // a DST day's run is still 23 h after the last
  });

  it("skip a player who played (or opted out) between being queued and the send, also from a message the previous Worker queued", async () => {
    const at = Date.parse("2027-07-01T15:00:00Z");
    const yesterday = (await dailyItem(dateDay("2027-06-30"))).id;
    const a = await streaker(INDIA, 6, "2027-06-30");
    const solvedSince = await streaker(INDIA, 3, "2027-06-30");
    const optedOut = await streaker(INDIA, 3, "2027-06-30");
    await db.prepare("UPDATE players SET last_solved_puzzle_id = ?, cur_streak = 4 WHERE id = ?").bind((await dailyItem(dateDay("2027-07-01"))).id, solvedSince).run();
    await db.prepare("UPDATE players SET streak_reminders = 0 WHERE id = ?").bind(optedOut).run();
    const sent: Sent[] = [];
    const acks: string[] = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
    const message = { body: { type: "send", zone: INDIA, puzzleId: yesterday, players: [a, solvedSince, optedOut] }, ack: () => acks.push("ack"), retry: () => acks.push("retry") };
    await deliverReminders(env, { messages: [message] } as unknown as MessageBatch<ReminderMessage>, async (_e, subs, msg, ttl) => void sent.push({ subs, msg, ttl }));
    vi.useRealTimers();
    expect(sent.map((s) => s.msg.title)).toEqual(["Your 6-day streak ends at midnight"]);
    expect(acks).toEqual(["ack"]);
  });

  it("stay small per invocation: pages in id order, ≤ 4 players and ≤ 8 pushes per send, zones in chunks", async () => {
    const at = Date.parse("2027-06-20T15:00:00Z");
    const ids = [];
    for (let i = 0; i < 30; i++) ids.push(await streaker(INDIA, 2, "2027-06-19", { subs: i === 0 ? 5 : 1 }));
    const { handled, sends, players, sent } = await run(at, 7);
    expect(players).toEqual(ids.sort((a, b) => a - b));
    expect(handled.filter((m) => m.type === "zones")).toHaveLength(Math.ceil(allZones().size / ZONES_PER_MESSAGE));
    expect(handled.filter((m) => m.type === "page" && m.zone === INDIA).length).toBe(Math.ceil(30 / 7) + (30 % 7 === 0 ? 1 : 0));
    // Other zones due at that hour have nobody with a streak: no messages for them (queue operations are scarce).
    expect(handled.filter((m) => m.type === "page" && m.zone !== INDIA)).toEqual([]);
    expect(sends.every((m) => m.players.length <= PER_MESSAGE)).toBe(true);
    // The player with 5 browsers gets the reminder on their 2 newest.
    expect(sent.find((s) => s.subs.length > 1)!.subs.map((s) => s.endpoint.split("/").at(-1))).toEqual(["4", "3"]);
    expect(sent.every((s) => s.subs.length <= SUBS_PER_PLAYER)).toBe(true);
  });

  it("claim from one range of players_streak_due_by_date per page, never a scan", async () => {
    const page = { type: "page", at: 0, zone: INDIA, date: "2027-06-19", after: 0 } as const;
    const plan = (await explain(sqlOf(claimDuePlayers(orm, page, 40)))).join("\n");
    expect(plan).toMatch(/SEARCH q USING INDEX players_streak_due_by_date \(last_solved_date=\? AND time_zone=\? AND rowid>\?\)/);
    expect(plan).not.toMatch(/SCAN q/);
    expect((await explain(sqlOf(zonesWithStreaks(orm, [INDIA], "2027-06-19")))).join("\n")).toMatch(/SEARCH q (EXISTS )?USING COVERING INDEX players_streak_due_by_date \(last_solved_date=\? AND time_zone=\?\)/);
  });
});
