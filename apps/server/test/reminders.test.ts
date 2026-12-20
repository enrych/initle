// Streak reminders (#91): who is due, once a day, and what the consumer sends.
import { dateDay } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { PushMessage, Subscription } from "../src/push";
import { CLAIM, ONCE_MS, type ReminderMessage, deliverReminders, dueZones, queueReminders } from "../src/reminders";
import { validZone } from "../src/zones";
import { dailyItem, db, explain, makePlayer } from "./helpers";

const INDIA = validZone("Asia/Kolkata")!;
const H = 3_600_000;

/** A player in `zone` whose streak of `streak` last solved the Daily of `lastSolved`, with a push subscription unless `sub: false`. */
async function streaker(zone: string, streak: number, lastSolved: string, opts: { sub?: boolean; reminders?: boolean } = {}) {
  const { player } = await makePlayer();
  const puzzle = (await dailyItem(dateDay(lastSolved))).id;
  await db
    .prepare("UPDATE players SET time_zone = ?, cur_streak = ?, best_streak = ?, last_solved_puzzle_id = ?, streak_reminders = ? WHERE id = ?")
    .bind(zone, streak, streak, puzzle, opts.reminders === false ? 0 : 1, player.id)
    .run();
  if (opts.sub !== false) {
    await db.prepare("INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, updated_at) VALUES (?, ?, 'k', 'a', 1)").bind(`https://fcm.googleapis.com/${player.account_id}`, player.id).run();
  }
  return player.id;
}

/** queueReminders against a stand-in queue: the messages it would send. */
async function queued(now: number, page?: number) {
  const sent: ReminderMessage[] = [];
  const REMINDERS = { sendBatch: async (msgs: { body: ReminderMessage }[]) => void sent.push(...msgs.map((m) => m.body)) };
  vi.spyOn(console, "log").mockImplementation(() => {});
  const n = await queueReminders({ ...env, REMINDERS } as unknown as Env, now, page);
  return { n, sent, ids: sent.flatMap((m) => m.players).sort((a, b) => a - b) };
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

describe("queueReminders", () => {
  const now = Date.parse("2027-06-10T15:00:00Z"); // 20:30 in India on the 10th

  it("queues only players whose streak runs from yesterday, who haven't played today, want reminders and can get a push", async () => {
    const due = await streaker(INDIA, 6, "2027-06-09");
    await streaker(INDIA, 6, "2027-06-09", { sub: false }); // notifications not allowed
    const playedToday = await streaker(INDIA, 6, "2027-06-10"); // already solved today
    await streaker(INDIA, 6, "2027-06-08"); // streak already broken
    await streaker(INDIA, 6, "2027-06-09", { reminders: false }); // opted out
    await streaker("America/New_York", 6, "2027-06-09"); // not evening there
    const failedToday = await streaker(INDIA, 6, "2027-06-09");
    await db.prepare("UPDATE players SET cur_streak = 0 WHERE id = ?").bind(failedToday).run(); // failed today's Daily

    const first = await queued(now);
    expect(first.ids).toEqual([due]);
    expect(first.sent).toEqual([{ zone: INDIA, puzzleId: (await dailyItem(dateDay("2027-06-09"))).id, players: [due] }]);
    // Once a day: the same hour again (a re-run, a DST repeat) queues nobody.
    expect((await queued(now)).n).toBe(0);
    expect((await queued(now + H)).n).toBe(0);
    // The next day (solved the 10th, not yet the 11th) it goes out again, and to who had played on the 10th.
    await db.prepare("UPDATE players SET last_solved_puzzle_id = ?, cur_streak = 7 WHERE id = ?").bind((await dailyItem(dateDay("2027-06-10"))).id, due).run();
    expect((await queued(now + 24 * H)).ids).toEqual([due, playedToday]);
    expect(ONCE_MS).toBeLessThan(23 * H); // a DST day's run is still 23 h after the last
  });

  it("pages through a big zone in id order, in messages of at most 50 players", async () => {
    const at = Date.parse("2027-06-20T15:00:00Z");
    const ids = [];
    for (let i = 0; i < 120; i++) ids.push(await streaker(INDIA, 2, "2027-06-19"));
    const { n, sent, ids: got } = await queued(at, 7);
    expect(n).toBe(120);
    expect(got).toEqual(ids.sort((a, b) => a - b));
    expect(sent.every((m) => m.players.length <= 50)).toBe(true);
  });

  it("reads one range of players_streak_due per page, never a scan", async () => {
    const plan = (await explain(CLAIM)).join("\n");
    expect(plan).toMatch(/SEARCH q USING INDEX players_streak_due \(last_solved_puzzle_id=\? AND time_zone=\? AND rowid>\?\)/);
    expect(plan).not.toMatch(/SCAN q/);
  });
});

describe("deliverReminders", () => {
  it("sends 'Your N-day streak ends at midnight' until the player's midnight, skipping anyone who played since", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-07-01T15:00:00Z")); // 20:30 IST: 3.5 h to midnight
    const yesterday = (await dailyItem(dateDay("2027-06-30"))).id;
    const a = await streaker(INDIA, 6, "2027-06-30");
    const solvedSince = await streaker(INDIA, 3, "2027-06-30");
    await db.prepare("UPDATE players SET last_solved_puzzle_id = ?, cur_streak = 4 WHERE id = ?").bind((await dailyItem(dateDay("2027-07-01"))).id, solvedSince).run();
    const optedOut = await streaker(INDIA, 3, "2027-06-30");
    await db.prepare("UPDATE players SET streak_reminders = 0 WHERE id = ?").bind(optedOut).run();

    const sent: { subs: Subscription[]; msg: PushMessage; ttl: number }[] = [];
    const send = async (_env: Env, subs: Subscription[], msg: PushMessage, ttl: number) => void sent.push({ subs, msg, ttl });
    const acks: string[] = [];
    const message = (players: number[]) => ({ body: { zone: INDIA, puzzleId: yesterday, players }, ack: () => acks.push("ack"), retry: () => acks.push("retry") });
    await deliverReminders(env, { messages: [message([a, solvedSince, optedOut])] } as unknown as MessageBatch<ReminderMessage>, send);
    vi.useRealTimers();

    expect(sent).toHaveLength(1);
    expect(sent[0]!.msg).toMatchObject({ kind: "streak", title: "Your 6-day streak ends at midnight", url: "/daily" });
    expect(sent[0]!.subs.map((s) => s.endpoint)).toEqual([expect.stringContaining("fcm.googleapis.com")]);
    expect(sent[0]!.ttl).toBe(3.5 * 3600);
    expect(acks).toEqual(["ack"]);
  });
});
