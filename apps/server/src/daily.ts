// Today's Daily, kept by the server per account (#50): one game per account per day, on every device.
// A row in daily_results holds the game so far (guess count, words found, guesses typed) or its result.
// Archive days are practice and stay stateless (signed progress tokens only, see index.ts).
import { ensureSchema } from "./db";
import type { Player } from "./social";

export type Attempt = { guess: string; newlyLocked: number };
/** One account's game of one Daily. `guesses` counts every guess the server took. */
export type DailyGame = { guesses: number; locked: number[]; attempts: Attempt[]; done: boolean; solved: boolean };

type Row = { guesses: number; solved: number; done: number; locked: string | null; attempts: string | null };

function parse<T>(json: string | null): T | null {
  if (json === null) return null;
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

/**
 * The account's game of `day`, or null before its first guess. `legacy`: a row from before the server kept the
 * words found (counted for leaderboards only), so `locked` is empty.
 */
export async function readGame(db: D1Database, playerId: string, day: number): Promise<(DailyGame & { legacy: boolean }) | null> {
  await ensureSchema(db);
  const r = await db.prepare("SELECT guesses, solved, done, locked, attempts FROM daily_results WHERE player_id = ? AND day = ?").bind(playerId, day).first<Row>();
  if (!r) return null;
  const locked = parse<number[]>(r.locked);
  return { guesses: r.guesses, done: !!r.done, solved: !!r.solved, locked: locked ?? [], attempts: parse<Attempt[]>(r.attempts) ?? [], legacy: locked === null };
}

/**
 * Save one guess, moving the game from `from` to `to`, but only if the stored game is still `from` (same guess
 * count, not finished). False when another request got there first (a double tap, a re-sent request, another
 * device): then nothing changed. Finishing updates the player's streak in the same transaction, guarded by the
 * finished row and the streak's last day, so a finish counts once.
 */
export async function saveGuess(db: D1Database, player: Player, day: number, from: DailyGame | null, to: DailyGame): Promise<boolean> {
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [];
  if (!from) {
    stmts.push(
      db
        .prepare("INSERT OR IGNORE INTO daily_results (player_id, day, guesses, solved, done, started_at, locked, attempts) VALUES (?, ?, 0, 0, 0, ?, '[]', '[]')")
        .bind(player.id, day, now),
    );
  }
  stmts.push(
    db
      .prepare("UPDATE daily_results SET guesses = ?, solved = ?, done = ?, locked = ?, attempts = ?, finished_at = ? WHERE player_id = ? AND day = ? AND guesses = ? AND done = 0")
      .bind(to.guesses, to.solved ? 1 : 0, to.done ? 1 : 0, JSON.stringify(to.locked), JSON.stringify(to.attempts), to.done ? now : null, player.id, day, from?.guesses ?? 0),
  );
  if (to.done) {
    const finished = (solved: 0 | 1) => `EXISTS (SELECT 1 FROM daily_results WHERE player_id = ?3 AND day = ?1 AND done = 1 AND solved = ${solved})`;
    const streak = "CASE WHEN last_solved_day = ?1 - 1 THEN cur_streak + 1 ELSE 1 END";
    stmts.push(
      to.solved
        ? db
            .prepare(`UPDATE players SET cur_streak = ${streak}, best_streak = MAX(best_streak, ${streak}), last_solved_day = ?1, last_seen = ?2 WHERE id = ?3 AND last_solved_day < ?1 AND ${finished(1)}`)
            .bind(day, now, player.id)
        : db.prepare(`UPDATE players SET cur_streak = 0, last_seen = ?2 WHERE id = ?3 AND last_solved_day < ?1 AND ${finished(0)}`).bind(day, now, player.id),
    );
  }
  const results = await db.batch(stmts);
  return (results[from ? 0 : 1]?.meta.changes ?? 0) > 0;
}
