// Players, friends, leaderboards.
import { dayDate } from "@initle/core";
import { Hono } from "hono";
import { track } from "../analytics";
import { dailyPuzzle } from "../content";
import { type AppEnv, ctxOf, error, json, mayCreate, playerToday, readJson, requestZone, whoOf } from "../http";
import { limit } from "../limits";
import { writesPaused } from "../maintenance";
import { player } from "../middleware";
import { FRIEND_CODE_RE, TOO_MANY, type Player, addFriend, deleteAccount, ensurePlayer, friendsBoard, globalBoard, liveStreak, publicProfile, readDailyRecord, readToken, removeFriend, upsertPlayer } from "../social";

/** The `day` asked for, up to the player's today (#91: their local date). */
const dayParam = (url: URL, today: number) => {
  const d = Number(url.searchParams.get("day") ?? today);
  return Number.isInteger(d) && d >= 1 && d <= today ? d : today;
};

/** The Daily of `day` (puzzles.daily_date): its results are keyed by the puzzle (#94). */
const puzzleOfDay = async (env: Env, day: number) => (await dailyPuzzle(env.DB, dayDate(day))).item.id;

/** The player as the app keeps it, with their Daily record. */
const meJson = async (db: D1Database, p: Player, today: number) => ({
  id: p.friend_code,
  name: p.name,
  avatar: p.avatar,
  hidden: !p.show_on_leaderboard,
  reminders: p.streak_reminders === 1,
  streak: liveStreak(p, today),
  best: p.best_streak,
  daily: await readDailyRecord(db, p.id, today),
});

export const social = new Hono<AppEnv>()
  // create: false: a player is made only once the name checks out (upsertPlayer).
  .post("/api/me", limit("profile", { create: false }), async (c) => {
    const token = readToken(c.req.raw);
    if (!token) return error(401, "Missing player token.");
    const body = (await readJson(c.req.raw)) as { name?: unknown; avatar?: unknown; hidden?: unknown; reminders?: unknown } | null;
    if (!body || typeof body.name !== "string" || typeof body.avatar !== "string") return error(400, "Pick a name.");
    const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
    const input = { name: body.name, avatar: body.avatar, hidden: flag(body.hidden), reminders: flag(body.reminders) };
    const res = await upsertPlayer(c.env.DB, token, input, mayCreate(c.env, c.req.raw), c.var.player);
    return "error" in res ? error(res.error === TOO_MANY ? 429 : 400, res.error) : json(await meJson(c.env.DB, res.player, playerToday(c.req.raw, res.player)));
  })
  // Delete my account and everything kept for it (#105). create: false: never makes a player just to delete it.
  // `forgetToken`: the page drops this device's token and starts again as a new guest.
  .delete("/api/me", limit("delete-account", { create: false }), async (c) => {
    const token = readToken(c.req.raw);
    if (!token) return error(401, "Missing player token.");
    const deleted = (await deleteAccount(c.env.DB, token)) !== null;
    return json({ ok: true, deleted, forgetToken: true });
  })
  .get("/api/me", async (c) => {
    const token = readToken(c.req.raw);
    if (!token) return error(401, "Missing player token.");
    // null: over the new-player limit, so no player was made. A normal answer: the app quietly plays on as a guest.
    const me = await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw));
    if (!me) return json(null);
    // Analytics: the app calls this once per open, so each call is a game_opened (every time, no de-duplication).
    // A guest without a player (above) sends nothing.
    ctxOf(c).waitUntil(track(c.env, whoOf(c.req.raw, me), "game_opened", {}));
    // Presence for the friends list ("active 12m ago"): the app calls this on open. At most one write a minute, or
    // when the browser's time zone changed (#91: it decides the player's today and when reminders go out).
    const now = Date.now();
    const zone = requestZone(c.req.raw);
    if (!writesPaused(c.env)) {
      ctxOf(c).waitUntil(
        c.env.DB.prepare("UPDATE players SET last_seen_at = ?1, time_zone = COALESCE(?4, time_zone) WHERE id = ?2 AND (last_seen_at < ?3 OR time_zone IS NOT COALESCE(?4, time_zone))")
          .bind(now, me.id, now - 60_000, zone)
          .run()
          .catch(() => {}),
      );
    }
    return json(await meJson(c.env.DB, me, playerToday(c.req.raw, me)));
  })
  .get("/api/players/:code{[A-Z0-9]{6,7}}", async (c) => {
    const code = c.req.param("code");
    const p = FRIEND_CODE_RE.test(code) ? await publicProfile(c.env.DB, code) : null;
    return p ? json(p) : error(404, "No player with that code.");
  })
  .get("/api/friends", player, async (c) => {
    const today = playerToday(c.req.raw, c.var.player);
    const day = dayParam(new URL(c.req.url), today);
    const players = await friendsBoard(c.env.DB, c.var.player, await puzzleOfDay(c.env, day));
    return json({ day, players });
  })
  .post("/api/friends", player, limit("friend"), async (c) => {
    const body = (await readJson(c.req.raw)) as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!FRIEND_CODE_RE.test(code)) return error(400, "Friend codes are 6 or 7 letters and numbers.");
    const res = await addFriend(c.env.DB, c.var.player, code);
    return "error" in res ? error(400, res.error) : json(res);
  })
  .delete("/api/friends/:code{[A-Z0-9]{6,7}}", player, limit("friend"), async (c) => {
    await removeFriend(c.env.DB, c.var.player, c.req.param("code"));
    return json({ ok: true });
  })
  .get("/api/leaderboard", async (c) => {
    const token = readToken(c.req.raw);
    const me = token ? await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw)) : null;
    const today = playerToday(c.req.raw, me);
    const day = dayParam(new URL(c.req.url), today);
    return json(await globalBoard(c.env.DB, day, await puzzleOfDay(c.env, day), me));
  });
