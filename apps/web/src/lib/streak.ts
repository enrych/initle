// The Daily streak and totals belong to the account: the server keeps them, and this device shows the copy it was last
// sent (with the player, and with the guess that finishes a Daily).
import { CONFIG, localDay } from "@initle/core/client";
import { cachedMe } from "./player";
import { browserTimeZone } from "./time";

export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };
export type StreakStatus = { streak: number; best: number; playedToday: boolean; atRisk: boolean };

export const STREAK_MILESTONES = [3, 7, 14, 30, 50, 100, 365];

const emptyRecord = (): DailyRecord => ({ played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) });

/** Today's Daily number on this device's local date (the Daily resets at local midnight). */
export function todayNumber(now = Date.now()): number {
  return localDay(browserTimeZone(), now);
}

/** This account's record; empty without one. */
export function getRecord(): DailyRecord {
  return cachedMe()?.daily ?? emptyRecord();
}

/** A streak survives if yesterday's (or today's) puzzle was solved. */
export function streakStatus(now = Date.now()): StreakStatus {
  const record = getRecord();
  const today = todayNumber(now);
  const alive = record.lastDay >= today - 1 && record.streak > 0;
  const playedToday = record.lastDay >= today;
  return { streak: alive ? record.streak : 0, best: record.best, playedToday, atRisk: alive && !playedToday };
}

/**
 * The record after `day`'s Daily finished. The server counted it (and sent the new record with the finishing guess,
 * or with the player when it finished on another device), so this is the account's record as last sent.
 */
export function updateRecord(_day: number, _solvedStage: number | null): DailyRecord {
  return getRecord();
}
