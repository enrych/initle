/**
 * A Daily's ranking (solved first, fewest attempts, fastest), as SQL on the daily_results alias `t`. These are the
 * daily_results_date_rank index's expressions (migrations/0022): a query must spell them the same for the index to
 * serve its order, so every query takes them from here.
 */
export const RANK = {
  unsolved: (t: string) => `${t}.solved_at IS NULL`,
  attempts: (t: string) => `json_array_length(${t}.attempts)`,
  ms: (t: string) => `COALESCE(${t}.solved_at, ${t}.failed_at) - ${t}.started_at`,
  order: (t: string) => `${RANK.unsolved(t)}, ${RANK.attempts(t)}, ${RANK.ms(t)}`,
};

/** The game is over: solved or out of attempts. */
export const finished = (t: string) => `COALESCE(${t}.solved_at, ${t}.failed_at) IS NOT NULL`;
