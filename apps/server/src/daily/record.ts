// A player's Daily record: the account owns it, so every device shows the same streak and totals.
import { CONFIG, dateDay } from "@initle/core";
import { LAST_SOLVED, liveStreak } from "../players/player";
import { RANK, finished } from "./ranking";

export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };

type DailyRecordRow = { cur_streak: number; best_streak: number; last_solved_date: string | null; played: number; wins: number; last_played_date: string | null } & Record<string, number>;

/** Solves by stage, as SQL: one column per stage, `s0` solved at the first attempt. */
const SOLVES_BY_STAGE = Array.from({ length: CONFIG.STAGES }, (_, stage) => `COALESCE(SUM(r.solved_at IS NOT NULL AND ${RANK.attempts("r")} = ${stage + 1}), 0) AS s${stage}`).join(", ");

/** The statement that reads player `playerId`'s record (toDailyRecord turns its row into one), for a batch of its own. */
export function dailyRecordQuery(db: D1Database, playerId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT p.cur_streak, p.best_streak, z.daily_date AS last_solved_date, COUNT(r.puzzle_id) AS played,
          COALESCE(SUM(r.solved_at IS NOT NULL), 0) AS wins, MAX(rz.daily_date) AS last_played_date, ${SOLVES_BY_STAGE}
        FROM players p ${LAST_SOLVED}
        LEFT JOIN daily_results r ON r.player_id = p.id AND ${finished("r")}
        LEFT JOIN puzzles rz ON rz.id = r.puzzle_id
        WHERE p.id = ?
        GROUP BY p.id`,
    )
    .bind(playerId);
}

/** The record as it stands on day `today` (the player's own today). No row (no such player): an empty record. */
export function toDailyRecord(row: DailyRecordRow | null | undefined, today: number): DailyRecord {
  if (!row) return { played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) };
  return {
    played: row.played,
    wins: row.wins,
    streak: liveStreak(row, today),
    best: row.best_streak,
    lastDay: row.last_played_date ? dateDay(row.last_played_date) : 0,
    dist: Array.from({ length: CONFIG.STAGES }, (_, stage) => row[`s${stage}`] ?? 0),
  };
}

export async function readDailyRecord(db: D1Database, playerId: number, today: number): Promise<DailyRecord> {
  return toDailyRecord(await dailyRecordQuery(db, playerId).first<DailyRecordRow>(), today);
}

export const toDailyRecordFromBatch = (row: unknown, today: number) => toDailyRecord(row as DailyRecordRow | undefined, today);
