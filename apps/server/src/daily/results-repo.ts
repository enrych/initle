// daily_results: each account's game of each Daily, and the streak a finish moves on.
import { type DailyRecord, type Puzzle, dayDate, sha256Hex } from "@initle/core";
import { QueryBuilder, and, dailyResults, devices, eq, isNotNull, isNull, lt, or, players, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { PLAYER_COLUMNS, type Player, playersAsP } from "../players/player";
import { forgetBoards } from "./boards";
import { type DailyGame, toGame } from "./game";
import { dailyRecordQuery, toDailyRecord } from "./record";
import { dailyStatsQuery, rememberDailyStats, toDailyStats } from "./stats";

const GAME_COLUMNS = { attempts: dailyResults.attempts, solved_at: dailyResults.solved_at, failed_at: dailyResults.failed_at };

/** The account's game of the Daily of `day` (puzzle `item`), or null before its first guess. */
export async function readGame(db: D1Database, playerId: number, day: number, item: Puzzle): Promise<DailyGame | null> {
  const r = await database(db)
    .select(GAME_COLUMNS)
    .from(dailyResults)
    .where(and(eq(dailyResults.player_id, playerId), eq(dailyResults.daily_date, dayDate(day))))
    .get();
  return r ? toGame(r, item) : null;
}

/** The token's player and their game of the Daily of `day` (null before its first guess), in one trip. Null when the token has no player yet. */
export async function findPlayerGame(db: D1Database, token: string, day: number, item: Puzzle): Promise<{ player: Player; game: DailyGame | null } | null> {
  const hash = await sha256Hex(token);
  const r = await database(db)
    .select({ player: PLAYER_COLUMNS, game: GAME_COLUMNS })
    .from(devices)
    .innerJoin(playersAsP, eq(playersAsP.id, devices.player_id))
    .leftJoin(dailyResults, and(eq(dailyResults.player_id, playersAsP.id), eq(dailyResults.daily_date, dayDate(day))))
    .where(eq(devices.token_hash, hash))
    .get();
  if (!r) return null;
  return { player: r.player, game: r.game ? toGame(r.game, item) : null };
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
  const orm = database(db);
  const now = Date.now();
  const date = dayDate(day);
  const start = startGame(orm, player.id, item.id, date, now);
  const move = moveGame(orm, player.id, date, from, to, now);
  if (!to.done) {
    const moved = from ? await move : (await orm.batch([start, move]))[1];
    return { saved: moved.meta.changes > 0, record: null };
  }
  // In the same trip, after this game: the player's record with the new streak, and the day's stats counted again, so
  // this isolate's copy stays fresh.
  const streak = finishStreak(orm, player.id, item.id, day, to.solved, now);
  const recordQuery = dailyRecordQuery(orm, player.id);
  const statsQuery = dailyStatsQuery(orm, date);
  const [moved, , record, stats] = from
    ? await orm.batch([move, streak, recordQuery, statsQuery])
    : await orm.batch([start, move, streak, recordQuery, statsQuery]).then(([, ...afterStart]) => afterStart);
  rememberDailyStats(date, toDailyStats(stats));
  forgetBoards();
  return { saved: moved.meta.changes > 0, record: toDailyRecord(record[0], day) };
}

const startGame = (orm: Database, playerId: number, puzzleId: string, date: string, now: number) =>
  orm.insert(dailyResults).values({ player_id: playerId, puzzle_id: puzzleId, daily_date: date, attempts: "[]", started_at: now }).onConflictDoNothing();

/** The game moves from `from` to `to` only while it is still `from`: same attempt count, not finished. */
function moveGame(orm: Database, playerId: number, date: string, from: DailyGame | null, to: DailyGame, now: number) {
  return orm
    .update(dailyResults)
    .set({ attempts: JSON.stringify(to.attempts), solved_at: to.done && to.solved ? now : null, failed_at: to.done && !to.solved ? now : null })
    .where(
      and(
        eq(dailyResults.player_id, playerId),
        eq(dailyResults.daily_date, date),
        eq(sql`json_array_length(${dailyResults.attempts})`, from?.guesses ?? 0),
        isNull(dailyResults.solved_at),
        isNull(dailyResults.failed_at),
      ),
    );
}

/** Moves the streak on, once, after the game finished: guarded by the finished row and the date of the last solve. */
function finishStreak(orm: Database, playerId: number, puzzleId: string, day: number, solved: boolean, now: number) {
  const date = dayDate(day);
  const notYet = or(isNull(players.last_solved_date), lt(players.last_solved_date, date));
  const outcome = solved ? dailyResults.solved_at : dailyResults.failed_at;
  const finishedAs = new QueryBuilder()
    .select({ one: sql`1` })
    .from(dailyResults)
    .where(and(eq(dailyResults.player_id, playerId), eq(dailyResults.daily_date, date), isNotNull(outcome)));
  const guard = and(eq(players.id, playerId), notYet, sql`EXISTS ${finishedAs}`);
  if (!solved) return orm.update(players).set({ cur_streak: 0, last_seen_at: now }).where(guard);
  // A streak goes on from a solve of the day before.
  const streak = sql<number>`CASE WHEN ${players.last_solved_date} = ${dayDate(day - 1)} THEN ${players.cur_streak} + 1 ELSE 1 END`;
  return orm
    .update(players)
    .set({ cur_streak: streak, best_streak: sql`MAX(${players.best_streak}, ${streak})`, last_solved_puzzle_id: puzzleId, last_solved_date: date, last_seen_at: now })
    .where(guard);
}
