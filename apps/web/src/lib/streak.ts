import { CONFIG, localDay } from "@initle/core/client";
import { store } from "./storage";
import { browserTimeZone } from "./time";

/** Daily streak record, kept on this device. */
export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };
export type StreakStatus = { streak: number; best: number; playedToday: boolean; atRisk: boolean };

const RECORD_KEY = "initle:daily:record";

export const STREAK_MILESTONES = [3, 7, 14, 30, 50, 100, 365];

const emptyRecord = (): DailyRecord => ({ played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) });

/** Today's Daily number on this device's local date (the Daily resets at local midnight). */
export function todayNumber(now = Date.now()): number {
  return localDay(browserTimeZone(), now);
}

export function getRecord(): DailyRecord {
  return { ...emptyRecord(), ...store.get<Partial<DailyRecord>>(RECORD_KEY, {}) };
}

/** A streak survives if yesterday's (or today's) puzzle was solved. */
export function streakStatus(now = Date.now()): StreakStatus {
  const record = getRecord();
  const today = todayNumber(now);
  const alive = record.lastDay >= today - 1 && record.streak > 0;
  const playedToday = record.lastDay >= today;
  return { streak: alive ? record.streak : 0, best: record.best, playedToday, atRisk: alive && !playedToday };
}

/** Counts `day`'s result once (a later call for the same day changes nothing). */
export function updateRecord(day: number, solvedStage: number | null): DailyRecord {
  const record = getRecord();
  if (record.lastDay >= day) return record;
  const next = solvedStage === null ? countMiss(record) : countSolve(record, day, solvedStage);
  const saved = { ...next, played: record.played + 1, lastDay: day };
  store.set(RECORD_KEY, saved);
  return saved;
}

function countSolve(record: DailyRecord, day: number, solvedStage: number): DailyRecord {
  const streak = record.lastDay === day - 1 ? record.streak + 1 : 1;
  const dist = record.dist.map((count, stage) => (stage === solvedStage ? count + 1 : count));
  return { ...record, wins: record.wins + 1, streak, best: Math.max(record.best, streak), dist };
}

const countMiss = (record: DailyRecord): DailyRecord => ({ ...record, streak: 0 });
