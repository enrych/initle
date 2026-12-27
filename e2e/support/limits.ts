// The Worker's rate-limit budgets, read from their owner: the `ratelimits` bindings in apps/server/wrangler.jsonc.
import { readFileSync } from "node:fs";

export type LimiterBinding = "IP_LIMITER" | "PLAY_LIMITER" | "WRITE_LIMITER" | "STAGE_LIMITER";

const BINDING_LINE = /"name": "(\w+)", "namespace_id": "\d+", "simple": \{ "limit": (\d+), "period": 60 \}/g;

/** Requests per key per minute, by binding. */
export function readBudgets(): Record<LimiterBinding, number> {
  const config = readFileSync("apps/server/wrangler.jsonc", "utf8");
  const budgets = Object.fromEntries([...config.matchAll(BINDING_LINE)].map(([, name, limit]) => [name, Number(limit)]));
  for (const name of ["IP_LIMITER", "PLAY_LIMITER", "WRITE_LIMITER", "STAGE_LIMITER"]) if (!budgets[name]) throw new Error(`no ${name} budget in wrangler.jsonc`);
  return budgets as Record<LimiterBinding, number>;
}
