// Today's Daily, kept by the server per account (#50): one game per account per Daily, on every device.
// A row in daily_results holds the game so far (the guesses typed, as `attempts`) or its result (`solved_at` or
// `failed_at`). The words found are recomputed from the attempts (#82 D12). Archive days are practice and stay
// stateless (signed progress tokens only, see routes/daily.ts).
import { type Item, cleanText, dayDate, evaluateGuess, parseJson, sha256Hex } from "@initle/core";
import { dailyStatsQuery, rememberDailyStats, toDailyStats } from "./db";
import { type DailyRecord, LAST_SOLVED, PLAYER_COLUMNS, type Player, dailyRecordQuery, forgetBoards, toDailyRecord } from "./social";

export type Attempt = { guess: string; newlyLocked: number };
/** One account's game of one Daily. `guesses` counts every guess the server took. */
export type DailyGame = { guesses: number; locked: number[]; attempts: Attempt[]; done: boolean; solved: boolean };

type Row = { attempts: string; solved_at: number | null; failed_at: number | null };

function parseAttempts(json: string): Attempt[] {
  const a = parseJson(json);
  return Array.isArray(a) ? (a as Attempt[]) : [];
}

/** The words found by these attempts, in the order they were found: each guess replayed against the puzzle. */
export function foundWords(item: Item, attempts: Attempt[]): number[] {
  const locked: number[] = [];
  for (const a of attempts) locked.push(...evaluateGuess(item.text, item.aliases, cleanText(a.guess ?? ""), locked).newlyLocked);
  return locked;
}

function toGame(r: Row, item: Item): DailyGame {
  const attempts = parseAttempts(r.attempts);
  const solved = r.solved_at !== null;
  return { guesses: attempts.length, attempts, locked: foundWords(item, attempts), solved, done: solved || r.failed_at !== null };
}

/** The account's game of the Daily `item`, or null before its first guess. */
export async function readGame(db: D1Database, playerId: number, item: Item): Promise<DailyGame | null> {
  const r = await db.prepare("SELECT attempts, solved_at, failed_at FROM daily_results WHERE player_id = ? AND puzzle_id = ?").bind(playerId, item.id).first<Row>();
  return r ? toGame(r, item) : null;
}

/**
 * The token's player and their game of the Daily `item` (null before its first guess) in one trip to D1 (#93), where
 * findPlayer then readGame took two. Null when the token has no player yet.
 */
export async function findPlayerGame(db: D1Database, token: string, item: Item): Promise<{ player: Player; game: DailyGame | null } | null> {
  const r = await db
    .prepare(
      `SELECT ${PLAYER_COLUMNS}, r.attempts, r.solved_at, r.failed_at
         FROM devices t JOIN players p ON p.id = t.player_id ${LAST_SOLVED}
         LEFT JOIN daily_results r ON r.player_id = p.id AND r.puzzle_id = ?
        WHERE t.token_hash = ?`,
    )
    .bind(item.id, await sha256Hex(token))
    .first<Player & { attempts: string | null; solved_at: number | null; failed_at: number | null }>();
  if (!r) return null;
  const { attempts, solved_at, failed_at, ...player } = r;
  return { player, game: attempts === null ? null : toGame({ attempts, solved_at, failed_at }, item) };
}

/**
 * Save one guess at the Daily of `day` (puzzle `item`), moving the game from `from` to `to`, but only if the stored
 * game is still `from` (same attempt count, not finished). False when another request got there first (a double tap,
 * a re-sent request, another device): then nothing changed. Finishing updates the player's streak in the same
 * transaction, guarded by the finished row and the date of the last solve, so a finish counts once.
 */
/** `saved`: false when another request got there first. `record`: the player's Daily record once this guess finished the game. */
export type SavedGuess = { saved: boolean; record: DailyRecord | null };

export async function saveGuess(db: D1Database, player: Player, day: number, item: Item, from: DailyGame | null, to: DailyGame): Promise<SavedGuess> {
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [];
  if (!from) {
    stmts.push(db.prepare("INSERT OR IGNORE INTO daily_results (player_id, puzzle_id, attempts, started_at) VALUES (?, ?, '[]', ?)").bind(player.id, item.id, now));
  }
  stmts.push(
    db
      .prepare(
        `UPDATE daily_results SET attempts = ?, solved_at = ?, failed_at = ?
          WHERE player_id = ? AND puzzle_id = ? AND json_array_length(attempts) = ? AND solved_at IS NULL AND failed_at IS NULL`,
      )
      .bind(JSON.stringify(to.attempts), to.done && to.solved ? now : null, to.done && !to.solved ? now : null, player.id, item.id, from?.guesses ?? 0),
  );
  if (to.done) {
    // ?1 player, ?2 puzzle, ?3 its date, ?4 the day before, ?5 now. A streak goes on from a solve of the day before.
    const lastDate = "(SELECT daily_date FROM puzzles WHERE id = last_solved_puzzle_id)";
    const notYet = `(last_solved_puzzle_id IS NULL OR ${lastDate} < ?3)`;
    const finishedAs = (col: string) => `EXISTS (SELECT 1 FROM daily_results WHERE player_id = ?1 AND puzzle_id = ?2 AND ${col} IS NOT NULL)`;
    const streak = `CASE WHEN ${lastDate} = ?4 THEN cur_streak + 1 ELSE 1 END`;
    stmts.push(
      to.solved
        ? db
            .prepare(
              `UPDATE players SET cur_streak = ${streak}, best_streak = MAX(best_streak, ${streak}), last_solved_puzzle_id = ?2, last_seen_at = ?5
                WHERE id = ?1 AND ${notYet} AND ${finishedAs("solved_at")}`,
            )
            .bind(player.id, item.id, dayDate(day), dayDate(day - 1), now)
        : db
            .prepare(`UPDATE players SET cur_streak = 0, last_seen_at = ?5 WHERE id = ?1 AND ${notYet} AND ${finishedAs("failed_at")}`)
            .bind(player.id, item.id, dayDate(day), dayDate(day - 1), now),
    );
    // In the same trip, after this game: the player's record with the new streak, and the day's stats counted
    // again, so this isolate's copy stays fresh (db.ts).
    stmts.push(dailyRecordQuery(db, player.id), dailyStatsQuery(db, item.id));
  }
  const results = await db.batch(stmts);
  const saved = (results[from ? 0 : 1]?.meta.changes ?? 0) > 0;
  if (!to.done) return { saved, record: null };
  rememberDailyStats(item.id, toDailyStats((results.at(-1)?.results ?? []) as Parameters<typeof toDailyStats>[0]));
  forgetBoards();
  return { saved, record: toDailyRecord(results.at(-2)?.results?.[0] as Parameters<typeof toDailyRecord>[0], day) };
}
