// daily_results: each account's game of each Daily, and the streak a finish moves on.
import { type DailyRecord, type Puzzle, dayDate, sha256Hex } from "@initle/core";
import { PLAYER_COLUMNS, type Player } from "../players/player";
import { forgetBoards } from "./boards";
import { type DailyGame, type GameRow, toGame } from "./game";
import { dailyRecordQuery, toDailyRecordFromBatch } from "./record";
import { type DailyStatsRow, dailyStatsQuery, rememberDailyStats, toDailyStats } from "./stats";

/** The account's game of the Daily of `day` (puzzle `item`), or null before its first guess. */
export async function readGame(db: D1Database, playerId: number, day: number, item: Puzzle): Promise<DailyGame | null> {
  const r = await db.prepare("SELECT attempts, solved_at, failed_at FROM daily_results WHERE player_id = ? AND daily_date = ?").bind(playerId, dayDate(day)).first<GameRow>();
  return r ? toGame(r, item) : null;
}

/** The token's player and their game of the Daily of `day` (null before its first guess), in one trip. Null when the token has no player yet. */
export async function findPlayerGame(db: D1Database, token: string, day: number, item: Puzzle): Promise<{ player: Player; game: DailyGame | null } | null> {
  const r = await db
    .prepare(
      `SELECT ${PLAYER_COLUMNS}, r.attempts, r.solved_at, r.failed_at
         FROM devices t JOIN players p ON p.id = t.player_id
         LEFT JOIN daily_results r ON r.player_id = p.id AND r.daily_date = ?
        WHERE t.token_hash = ?`,
    )
    .bind(dayDate(day), await sha256Hex(token))
    .first<Player & { attempts: string | null; solved_at: number | null; failed_at: number | null }>();
  if (!r) return null;
  const { attempts, solved_at, failed_at, ...player } = r;
  return { player, game: attempts === null ? null : toGame({ attempts, solved_at, failed_at }, item) };
}

/** `saved`: false when another request got there first. `record`: the player's Daily record once this guess finished the game. */
export type SavedGuess = { saved: boolean; record: DailyRecord | null };

/**
 * Save one guess at the Daily of `day` (puzzle `item`), moving the game from `from` to `to`, but only if the stored
 * game is still `from` (same attempt count, not finished). False when another request got there first (a double tap,
 * a re-sent request, another device): then nothing changed. Finishing updates the player's streak in the same
 * transaction, guarded by the finished row and the date of the last solve, so a finish counts once.
 */
export async function saveGuess(db: D1Database, player: Player, day: number, item: Puzzle, from: DailyGame | null, to: DailyGame): Promise<SavedGuess> {
  const now = Date.now();
  const date = dayDate(day);
  const start = from ? null : startGame(db, player.id, item.id, date, now);
  const move = moveGame(db, player.id, date, from, to, now);
  // In the same trip, after this game: the player's record with the new streak, and the day's stats counted again, so
  // this isolate's copy stays fresh.
  const finish = to.done ? [finishStreak(db, player.id, item.id, day, to.solved, now), dailyRecordQuery(db, player.id), dailyStatsQuery(db, date)] : [];
  const results = await db.batch([...(start ? [start] : []), move, ...finish]);
  const saved = (results[start ? 1 : 0]?.meta.changes ?? 0) > 0;
  if (!to.done) return { saved, record: null };
  const [record, stats] = results.slice(-2);
  rememberDailyStats(date, toDailyStats((stats?.results ?? []) as DailyStatsRow[]));
  forgetBoards();
  return { saved, record: toDailyRecordFromBatch(record?.results?.[0], day) };
}

const startGame = (db: D1Database, playerId: number, puzzleId: string, date: string, now: number) =>
  db.prepare("INSERT OR IGNORE INTO daily_results (player_id, puzzle_id, daily_date, attempts, started_at) VALUES (?, ?, ?, '[]', ?)").bind(playerId, puzzleId, date, now);

function moveGame(db: D1Database, playerId: number, date: string, from: DailyGame | null, to: DailyGame, now: number) {
  return db
    .prepare(
      `UPDATE daily_results SET attempts = ?, solved_at = ?, failed_at = ?
        WHERE player_id = ? AND daily_date = ? AND json_array_length(attempts) = ? AND solved_at IS NULL AND failed_at IS NULL`,
    )
    .bind(JSON.stringify(to.attempts), to.done && to.solved ? now : null, to.done && !to.solved ? now : null, playerId, date, from?.guesses ?? 0);
}

/** ?1 player, ?2 puzzle, ?3 the Daily's date, ?4 the day before, ?5 now. A streak goes on from a solve of the day before. */
function finishStreak(db: D1Database, playerId: number, puzzleId: string, day: number, solved: boolean, now: number) {
  const notYet = "(last_solved_date IS NULL OR last_solved_date < ?3)";
  const finishedAs = (col: string) => `EXISTS (SELECT 1 FROM daily_results WHERE player_id = ?1 AND daily_date = ?3 AND ${col} IS NOT NULL)`;
  const streak = "CASE WHEN last_solved_date = ?4 THEN cur_streak + 1 ELSE 1 END";
  const sql = solved
    ? `UPDATE players SET cur_streak = ${streak}, best_streak = MAX(best_streak, ${streak}), last_solved_puzzle_id = ?2, last_solved_date = ?3, last_seen_at = ?5
        WHERE id = ?1 AND ${notYet} AND ${finishedAs("solved_at")}`
    : `UPDATE players SET cur_streak = 0, last_seen_at = ?5 WHERE id = ?1 AND ${notYet} AND ${finishedAs("failed_at")}`;
  return db.prepare(sql).bind(playerId, puzzleId, dayDate(day), dayDate(day - 1), now);
}
