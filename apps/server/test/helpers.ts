import { env } from "cloudflare:workers";
import { type Player, sha256, upsertPlayer } from "../src/social";

export const db = env.DB;

let n = 0;
/** A fresh random device token (32 hex chars). */
export const newToken = () => (++n).toString(16).padStart(8, "0") + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** A player with its own device token. Returns the token too (to sign in or link it). */
export async function makePlayer(name = "Tester", opts: { hidden?: boolean } = {}): Promise<{ player: Player; token: string; hash: string }> {
  const token = newToken();
  const res = await upsertPlayer(db, token, { name, avatar: "fox", hidden: opts.hidden }, async () => true);
  if ("error" in res) throw new Error(res.error);
  return { player: res.player, token, hash: await sha256(token) };
}

/** A finished (or in-progress) Daily row, with a time taken of `ms`. */
export async function putResult(playerId: string, day: number, r: { guesses: number; solved: boolean; done?: boolean; ms?: number }) {
  await db
    .prepare("INSERT INTO daily_results (player_id, day, guesses, solved, done, started_at, finished_at) VALUES (?, ?, ?, ?, ?, 1000, ?)")
    .bind(playerId, day, r.guesses, r.solved ? 1 : 0, (r.done ?? true) ? 1 : 0, 1000 + (r.ms ?? 5000))
    .run();
}

export async function setStreak(playerId: string, cur: number, best: number, lastDay: number) {
  await db.prepare("UPDATE players SET cur_streak = ?, best_streak = ?, last_solved_day = ? WHERE id = ?").bind(cur, best, lastDay, playerId).run();
}

export const count = async (table: string, where = "1=1", ...binds: unknown[]) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(...binds).first<{ n: number }>())!.n;

/** D1 trips: every statement run on its own, and every batch, counts one. */
export function countingDb(real: D1Database) {
  const trips = { n: 0 };
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = {
      bind: (...a: unknown[]) => wrap(s.bind(...a)),
      first: (...a: [string?]) => (trips.n++, s.first(...(a as []))),
      all: () => (trips.n++, s.all()),
      run: () => (trips.n++, s.run()),
      raw: (...a: unknown[]) => (trips.n++, (s.raw as (...x: unknown[]) => unknown)(...a)),
    } as unknown as D1PreparedStatement;
    realOf.set(w, s);
    return w;
  };
  const db = {
    prepare: (q: string) => wrap(real.prepare(q)),
    batch: (stmts: D1PreparedStatement[]) => (trips.n++, real.batch(stmts.map((s) => realOf.get(s) ?? s))),
  } as unknown as D1Database;
  return { db, trips };
}
