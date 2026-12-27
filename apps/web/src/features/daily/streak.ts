// The Daily streak belongs to the player, signed in or not: the server keeps it and decides the player's today, and
// this device shows the copy it was last sent with the player (asked again when that date ends: shared/player).
import type { DailyResult, Me } from "@initle/core/client";
import { cachedMe, rememberPlayer, useCachedMe } from "../../shared/player/player";
import { store } from "../../shared/storage/storage";

export type StreakStatus = { streak: number; playedToday: boolean; atRisk: boolean };

/** Where builds before the server owned the streak kept a device copy of it. */
const DEVICE_RECORD_KEY = "initle:daily:record";

/** Where the player's streak stands today, re-rendering when the server sends the player again. */
export function useStreakStatus(): StreakStatus {
  return streakStatusOf(useCachedMe());
}

/** The server's streak on its today for the player, at risk until that day's Daily is played. No player: none. */
export function streakStatusOf(me: Pick<Me, "today" | "streak" | "lastPlayedDay"> | null): StreakStatus {
  if (!me) return { streak: 0, playedToday: false, atRisk: false };
  const playedToday = me.lastPlayedDay !== null && me.lastPlayedDay >= me.today;
  return { streak: me.streak, playedToday, atRisk: me.streak > 0 && !playedToday };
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
