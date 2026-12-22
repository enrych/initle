import { type SQLiteColumn, sql } from "@initle/db";

/** A daily_results table or alias: the columns a game's ranking reads. */
export type GameColumns = Record<"attempts" | "solved_at" | "failed_at" | "started_at", SQLiteColumn>;

/**
 * A Daily's ranking (solved first, fewest attempts, fastest), on daily_results or an alias of it. These are the
 * daily_results_date_rank index's expressions (migrations/0022): a query must spell them the same for the index to
 * serve its order, so every query takes them from here.
 */
export const RANK = {
  unsolved: (t: GameColumns) => sql<number>`${t.solved_at} IS NULL`,
  attempts: (t: GameColumns) => sql<number>`json_array_length(${t.attempts})`,
  ms: (t: GameColumns) => sql<number | null>`COALESCE(${t.solved_at}, ${t.failed_at}) - ${t.started_at}`,
  order: (t: GameColumns) => [RANK.unsolved(t), RANK.attempts(t), RANK.ms(t)],
};

/** The game is over: solved or out of attempts. */
export const finished = (t: GameColumns) => sql<number>`COALESCE(${t.solved_at}, ${t.failed_at}) IS NOT NULL`;
