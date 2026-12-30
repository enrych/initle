// #91 (#82 D16): a player's day is their local date; streaks are alive or lapsed on each player's own date.
import { DAY_MS, dateDay, dayNumber, HOUR_MS, localDay, type Me, MINUTE_MS, TOKEN_HEADER, ZONE_HEADER } from "@initle/core";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { validZone } from "../src/platform/time-zones";
import { addFriend } from "../src/players/friends";
import { publicProfile } from "../src/players/players";
import { players } from "../src/players/routes";
import { db, makePlayer, setStreak } from "./helpers";

const INDIA = validZone("Asia/Kolkata")!;

/** GET /api/me as the app sends it on open, from a browser in `zone` (none: an old page, a script). */
async function openApp(token: string, zone?: string) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const headers: Record<string, string> = { [TOKEN_HEADER]: token };
  if (zone) headers[ZONE_HEADER] = zone;
  const res = await players.request("/api/me", { headers }, env, ctx);
  await Promise.allSettled(pending);
  return (await res.json()) as Me;
}
const zoneOf = async (id: number) => (await db.prepare("SELECT time_zone FROM players WHERE id = ?").bind(id).first<{ time_zone: string | null }>())!.time_zone;

afterEach(() => {
  vi.useRealTimers();
});

describe("the player's today", () => {
  it("is their local date in the zone stored: the first one sent, another one only while both show the same date", async () => {
    // 2027-08-10 12:00 UTC: 02:00 on the 11th in Kiritimati (UTC+14), 17:30 on the 10th in India.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-08-10T12:00:00Z"));
    const { player, token } = await makePlayer();
    // Played the 9th: alive wherever today is the 9th or the 10th, lapsed where it is already the 11th.
    await setStreak(player.id, 4, 4, dateDay("2027-08-09"));
    expect(await openApp(token)).toMatchObject({ streak: 4, lastDailyDay: dateDay("2027-08-09") });
    expect((await openApp(token, "Mars/Olympus")).streak).toBe(4);
    expect(await zoneOf(player.id)).toBeNull();
    expect((await openApp(token, "Pacific/Kiritimati")).streak).toBe(0);
    expect(await zoneOf(player.id)).toBe("Pacific/Kiritimati");
    // No zone sent: the stored one.
    expect((await openApp(token)).streak).toBe(0);
    // India shows the 10th while Kiritimati shows the 11th: the stored zone stays.
    expect((await openApp(token, INDIA)).streak).toBe(0);
    expect(await zoneOf(player.id)).toBe("Pacific/Kiritimati");
    // 19:00 UTC: the 11th in both (00:30 in India), so India takes over.
    vi.setSystemTime(Date.parse("2027-08-10T19:00:00Z"));
    await openApp(token, INDIA);
    expect(await zoneOf(player.id)).toBe(INDIA);
    expect(Math.abs(localDay("Pacific/Kiritimati", Date.now()) - dayNumber(Date.now()))).toBeLessThanOrEqual(1);
  });

  it("stores only zones the runtime knows, an old alias as its canonical name", async () => {
    // Both names of India's zone are stored as the one this runtime lists (ICU's: still "Asia/Calcutta").
    expect(validZone("Asia/Kolkata")).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
    expect(validZone("Asia/Calcutta")).toBe(validZone("Asia/Kolkata"));
    expect(validZone("UTC")).toBe("UTC");
    expect(validZone("Etc/GMT+12")).toBe("Etc/GMT+12");
    for (const bad of ["", "Mars/Olympus", "../etc/passwd", "x".repeat(65), 5, null]) expect(validZone(bad)).toBeNull();
    const { player, token } = await makePlayer();
    await openApp(token, "America/Sao_Paulo");
    expect(await zoneOf(player.id)).toBe("America/Sao_Paulo");
  });

  it("is null for the last day played until a Daily is played", async () => {
    const { token } = await makePlayer();
    expect(await openApp(token)).toMatchObject({ streak: 0, lastDailyDay: null });
  });
});

describe("the player's date the app is sent (#238)", () => {
  it("is the server's today for the player and the time left in it, and moves on at their midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-08-10T23:30:00Z"));
    const { player, token } = await makePlayer();
    await setStreak(player.id, 4, 4, dateDay("2027-08-10"));
    expect(await openApp(token, "UTC")).toMatchObject({ today: dateDay("2027-08-10"), msLeftToday: 30 * MINUTE_MS, streak: 4, lastDailyDay: dateDay("2027-08-10") });
    vi.setSystemTime(Date.parse("2027-08-11T00:00:00Z"));
    expect(await openApp(token, "UTC")).toMatchObject({ today: dateDay("2027-08-11"), msLeftToday: DAY_MS, streak: 4, lastDailyDay: dateDay("2027-08-10") });
  });

  it("stays on the stored zone's date while the requested zone shows another, then on the new zone's", async () => {
    // 2027-08-10 12:00 UTC: 02:00 on the 11th in Kiritimati (UTC+14), 17:30 on the 10th in India.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-08-10T12:00:00Z"));
    const { token } = await makePlayer();
    await openApp(token, "Pacific/Kiritimati");
    // Still the 11th in Kiritimati, which ends at 10:00 UTC on the 11th.
    expect(await openApp(token, INDIA)).toMatchObject({ today: dateDay("2027-08-11"), msLeftToday: 22 * HOUR_MS });
    // 19:00 UTC: the 11th in both, so India decides: 00:30 on the 11th, 23.5 h left.
    vi.setSystemTime(Date.parse("2027-08-10T19:00:00Z"));
    expect(await openApp(token, INDIA)).toMatchObject({ today: dateDay("2027-08-11"), msLeftToday: 23.5 * HOUR_MS });
  });
});

describe("streaks on boards use each player's own date", () => {
  it("friends, profiles and the global streak board: alive or lapsed by the player's zone, not the viewer's", async () => {
    // 2027-08-10 12:00 UTC: 02:00 on the 11th in Kiritimati (UTC+14), 00:00 on the 10th in Etc/GMT+12.
    const now = Date.parse("2027-08-10T12:00:00Z");
    const viewer = (await makePlayer("Viewer")).player;
    const ahead = (await makePlayer("Ahead")).player;
    const behind = (await makePlayer("Behind")).player;
    for (const [p, zone] of [[ahead, "Pacific/Kiritimati"], [behind, "Etc/GMT+12"]] as const) {
      await db.prepare("UPDATE players SET time_zone = ?, current_streak = 30, best_streak = 30, last_daily_date = ? WHERE id = ?").bind(zone, "2027-08-09", p.id).run();
      await addFriend(db, viewer, p.friend_code);
    }
    // Both played the 9th: lapsed for Ahead (their yesterday is the 10th), alive for Behind (it's their 10th).
    const rows = await friendsBoard(db, viewer, dayNumber(now), now);
    expect(Object.fromEntries(rows.map((r) => [r.name, r.streak]))).toMatchObject({ Ahead: 0, Behind: 30 });
    expect((await publicProfile(db, ahead.friend_code, now))!.streak).toBe(0);
    expect((await publicProfile(db, behind.friend_code, now))!.streak).toBe(30);
    forgetBoards();
    const names = (await globalBoard(db, null, dayNumber(now), now)).streaks.map((r) => r.name);
    expect(names).toContain("Behind");
    expect(names).not.toContain("Ahead");
  });
});
