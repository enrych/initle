/**
 * How many times faster the Worker's game timers run (a room's round and reveal, a Solo game): 1, but for
 * TEST_TIME_SCALE, which only the test Workers set (never wrangler.jsonc or production).
 */
export const timeScale = (env: Pick<Env, "TEST_TIME_SCALE">): number => Number(env.TEST_TIME_SCALE) || 1;
