import { Hono } from "hono";
import { track } from "../analytics/analytics";
import { readDailyRecord } from "../daily/record";
import { whoOf } from "../analytics/who";
import { HttpError, respondToError } from "../platform/errors";
import { readJson } from "../platform/request";
import { ctxOf, error, json } from "../platform/responses";
import { addFriend, removeFriend } from "./friends";
import { FRIEND_CODE_RE, type Player, liveStreak, playerToday } from "./player";
import { type ProfileInput, deleteAccount, ensurePlayer, publicProfile, rememberOpened, saveProfile } from "./players";
import { type PlayerEnv, limit, mayCreate, player, requireToken } from "./resolve-player";

/** The player as the app keeps it, with their Daily record. */
const meResponse = async (db: D1Database, p: Player, today: number) => ({
  id: p.friend_code,
  name: p.name,
  avatar: p.avatar,
  hidden: !p.show_on_leaderboard,
  reminders: p.streak_reminders === 1,
  streak: liveStreak(p, today),
  best: p.best_streak,
  daily: await readDailyRecord(db, p.id, today),
});

function parseProfile(body: unknown): ProfileInput {
  const b = body as { name?: unknown; avatar?: unknown; hidden?: unknown; reminders?: unknown } | null;
  if (!b || typeof b.name !== "string" || typeof b.avatar !== "string") throw new HttpError(400, "Pick a name.");
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  return { name: b.name, avatar: b.avatar, hidden: flag(b.hidden), reminders: flag(b.reminders) };
}

function parseFriendCode(body: unknown): string {
  const raw = (body as { code?: unknown } | null)?.code;
  const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!FRIEND_CODE_RE.test(code)) throw new HttpError(400, "Friend codes are 6 or 7 letters and numbers.");
  return code;
}

export const players = new Hono<PlayerEnv>()
  .onError(respondToError)
  // create: false: a player is made only once the name checks out (saveProfile).
  .post("/api/me", limit("profile", { create: false }), async (c) => {
    const token = requireToken(c.req.raw);
    const input = parseProfile(await readJson(c.req.raw));
    const me = await saveProfile(c.env.DB, token, input, mayCreate(c.env, c.req.raw), c.var.player);
    return json(await meResponse(c.env.DB, me, playerToday(c.req.raw, me)));
  })
  // Delete my account and everything kept for it. create: false: never makes a player just to delete it.
  // `forgetToken`: the page drops this device's token and starts again as a new guest.
  .delete("/api/me", limit("delete-account", { create: false }), async (c) => {
    const deleted = (await deleteAccount(c.env.DB, requireToken(c.req.raw))) !== null;
    return json({ ok: true, deleted, forgetToken: true });
  })
  .get("/api/me", async (c) => {
    const token = requireToken(c.req.raw);
    // null: over the new-player limit, so no player was made. A normal answer: the app quietly plays on as a guest.
    const me = await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw));
    if (!me) return json(null);
    // The app calls this once per open: a game_opened for analytics, and presence for the friends list.
    ctxOf(c).waitUntil(track(c.env, whoOf(c.req.raw, me), "game_opened", {}));
    rememberOpened(c.env, ctxOf(c), c.req.raw, me);
    return json(await meResponse(c.env.DB, me, playerToday(c.req.raw, me)));
  })
  .get("/api/players/:code{[A-Z0-9]{6,7}}", async (c) => {
    const code = c.req.param("code");
    const profile = FRIEND_CODE_RE.test(code) ? await publicProfile(c.env.DB, code) : null;
    return profile ? json(profile) : error(404, "No player with that code.");
  })
  .post("/api/friends", player, limit("friend"), async (c) => {
    return json(await addFriend(c.env.DB, c.var.player!, parseFriendCode(await readJson(c.req.raw))));
  })
  .delete("/api/friends/:code{[A-Z0-9]{6,7}}", player, limit("friend"), async (c) => {
    await removeFriend(c.env.DB, c.var.player!, c.req.param("code"));
    return json({ ok: true });
  });
