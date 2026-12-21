// The Daily streak and totals belong to the player, signed in or not: the server keeps them, and this device shows the
// copy it was last sent (with the player, and with the guess that finishes a Daily).
import { CONFIG, localDay } from "@initle/core/client";
import { useCachedMe } from "./player";
import { store } from "./storage";
import { browserTimeZone } from "./time";

export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };
export type StreakStatus = { streak: number; best: number; playedToday: boolean; atRisk: boolean };

/** Where builds before the server owned the streak kept a device copy of it. */
const DEVICE_RECORD_KEY = "initle:daily:record";

export const STREAK_MILESTONES = [3, 7, 14, 30, 50, 100, 365];

const emptyRecord = (): DailyRecord => ({ played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) });

/** Today's Daily number on this device's local date (the Daily resets at local midnight). */
export function todayNumber(now = Date.now()): number {
  return localDay(browserTimeZone(), now);
}

/** The player's record as last sent by the server, re-rendering when a new one arrives; empty without a player. */
export function useDailyRecord(): DailyRecord {
  return useCachedMe()?.daily ?? emptyRecord();
}

/** Where the player's streak stands today, re-rendering when a new record arrives. */
export function useStreakStatus(now = Date.now()): StreakStatus {
  return streakStatusOf(useDailyRecord(), todayNumber(now));
}

/** A streak survives if yesterday's (or today's) puzzle was solved. */
export function streakStatusOf(record: DailyRecord, today: number): StreakStatus {
  const alive = record.lastDay >= today - 1 && record.streak > 0;
  const playedToday = record.lastDay >= today;
  return { streak: alive ? record.streak : 0, best: record.best, playedToday, atRisk: alive && !playedToday };
}

/**
 * At startup: drop the device copy of the streak older builds kept, now that the server owns it. Nothing reads it;
 * this can go once every device has opened a build that has it.
 */
export function forgetDeviceStreakCopy() {
  store.remove(DEVICE_RECORD_KEY);
}
