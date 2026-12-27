// The Daily streak belongs to the player, signed in or not: the server keeps it, and this device shows the copy it
// was last sent with the player.
import { type DailyResult, localDay, type Me } from "@initle/core/client";
import { cachedMe, rememberPlayer, useCachedMe } from "../../shared/player/player";
import { store } from "../../shared/storage/storage";
import { browserTimeZone } from "../../shared/time/time";

export type StreakStatus = { streak: number; playedToday: boolean; atRisk: boolean };

/** Where builds before the server owned the streak kept a device copy of it. */
const DEVICE_RECORD_KEY = "initle:daily:record";

/** Today's Daily number on this device's local date (the Daily resets at local midnight). */
export function todayNumber(now = Date.now()): number {
  return localDay(browserTimeZone(), now);
}

/** Where the player's streak stands today, re-rendering when the server sends the player again. */
export function useStreakStatus(now = Date.now()): StreakStatus {
  return streakStatusOf(useCachedMe(), todayNumber(now));
}

/** A streak survives if yesterday's (or today's) Daily was played. No player, or no Daily played yet: none. */
export function streakStatusOf(me: Pick<Me, "streak" | "lastPlayedDay"> | null, today: number): StreakStatus {
  const lastPlayedDay = me?.lastPlayedDay ?? null;
  if (!me || lastPlayedDay === null) return { streak: 0, playedToday: false, atRisk: false };
  const alive = lastPlayedDay >= today - 1 && me.streak > 0;
  const playedToday = lastPlayedDay >= today;
  return { streak: alive ? me.streak : 0, playedToday, atRisk: alive && !playedToday };
}

/** A Daily just ended: the player's streak as the server counted it, on this device until the server sends the player again. */
export function rememberDailyPlayed({ day, streak, best }: Pick<DailyResult, "day" | "streak" | "best">) {
  const me = cachedMe();
  if (!me) return;
  rememberPlayer({ ...me, streak, best, lastPlayedDay: Math.max(me.lastPlayedDay ?? day, day) });
}

/**
 * At startup: drop the device copy of the streak older builds kept, now that the server owns it. Nothing reads it;
 * this can go once every device has opened a build that has it.
 */
export function forgetDeviceStreakCopy() {
  store.remove(DEVICE_RECORD_KEY);
}
