// A player's Daily record: the account owns it, so every device shows the same streak and totals.
import { CONFIG, type DailyRecord, dateDay } from "@initle/core";
import { alias, and, dailyResults, eq, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { liveStreak, playersAsP } from "../players/player";
import { RANK, finished } from "./ranking";

const results = alias(dailyResults, "r");

/** Solves by stage: one column per stage, `s0` solved at the first attempt. */
const stageColumn = (stage: number) => `s${stage}`;
const SOLVES_BY_STAGE = Object.fromEntries(
  Array.from({ length: CONFIG.STAGES }, (_, stage) => [
    stageColumn(stage),
    sql<number>`COALESCE(SUM(${results.solved_at} IS NOT NULL AND ${RANK.attempts(results)} = ${sql.raw(String(stage + 1))}), 0)`.as(stageColumn(stage)),
  ]),
);

/** One player's record: their finished games, found through daily_results_player_date (player_id first). */
export const dailyRecordQuery = (orm: Database, playerId: number) =>
  orm
    .select({
      cur_streak: playersAsP.cur_streak,
      best_streak: playersAsP.best_streak,
      last_solved_date: playersAsP.last_solved_date,
      played: sql<number>`COUNT(${results.daily_date})`.as("played"),
      wins: sql<number>`COALESCE(SUM(${results.solved_at} IS NOT NULL), 0)`.as("wins"),
      last_played_date: sql<string | null>`MAX(${results.daily_date})`.as("last_played_date"),
      solvesByStage: SOLVES_BY_STAGE,
    })
    .from(playersAsP)
    .leftJoin(results, and(eq(results.player_id, playersAsP.id), finished(results)))
    .where(eq(playersAsP.id, playerId))
    .groupBy(playersAsP.id);

type DailyRecordRow = Awaited<ReturnType<typeof dailyRecordQuery>>[number];

/** The record as it stands on day `today` (the player's own today). No row (no such player): an empty record. */
export function toDailyRecord(row: DailyRecordRow | undefined, today: number): DailyRecord {
  if (!row) return { played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) };
  return {
    played: row.played,
    wins: row.wins,
    streak: liveStreak(row, today),
    best: row.best_streak,
    lastDay: row.last_played_date ? dateDay(row.last_played_date) : 0,
    dist: Array.from({ length: CONFIG.STAGES }, (_, stage) => row.solvesByStage[stageColumn(stage)] ?? 0),
  };
}

export async function readDailyRecord(db: D1Database, playerId: number, today: number): Promise<DailyRecord> {
  const [row] = await dailyRecordQuery(database(db), playerId);
  return toDailyRecord(row, today);
}
