import { FRIEND_CODE_RE, type Me, dateDay } from "@initle/core";
import { Hono } from "hono";
import { track, whoOf } from "../analytics/analytics";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { parseBody, readJson } from "../platform/request";
import { ctxOf, error, json } from "../platform/responses";
import { addFriend, removeFriend } from "./friends";
import { database } from "@initle/db/d1";
import { liveStreak, loadStreak } from "../daily/streak";
import { type Player, msLeftInPlayerToday, playerToday } from "./player";
import { deleteAccount, publicProfile, rememberOpened, saveProfile } from "./players";
import { ADD_FRIEND_INVALID, AddFriendRequest, PROFILE_INVALID, ProfileRequest } from "./requests";
import { type PlayerEnv, findRequestPlayer, limit, mayCreate, player, requireToken, resolvePlayer } from "./resolve-player";

/** The player as the app keeps it, with their own today as this request decides it, and their streak on it. */
async function meResponse(db: D1Database, req: Request, p: Player): Promise<Me> {
  const today = playerToday(req, p);
  const streak = await loadStreak(database(db), p.id);
  return {
    id: p.friend_code,
    name: p.name,
    photoUrl: p.photo_url,
    today,
    msLeftToday: msLeftInPlayerToday(req, p),
    streak: liveStreak(streak, today),
    best: streak.best,
    lastDailyDay: streak.lastDailyDate === null ? null : dateDay(streak.lastDailyDate),
  };
}

export const players = new Hono<PlayerEnv>()
  .onError(respondToError)
  // create: false: a player is made only once the name checks out (saveProfile).
  .post("/api/me", limit("profile", { create: false }), async (c) => {
    requireToken(c.req.raw);
    const existing = await findRequestPlayer(c);
    const input = parseBody(ProfileRequest, await readJson(c.req.raw), PROFILE_INVALID);
    const me = await saveProfile(c.env.DB, existing, input, mayCreate(c.env, c.req.raw));
    c.set("player", me);
    return json(await meResponse(c.env.DB, c.req.raw, me));
  })
  // Delete my account and everything kept for it. create: false: never makes a player just to delete it.
  // `forgetToken`: the page drops this device's token and starts again as a new guest.
  .delete("/api/me", limit("delete-account", { create: false }), async (c) => {
    requireToken(c.req.raw);
    const me = await findRequestPlayer(c);
    const deleted = me !== null && (await deleteAccount(c.env.DB, me));
    // Gone: the device is handed no token for it.
    c.set("player", null);
    return json({ ok: true, deleted, forgetToken: true });
  })
  .get("/api/me", async (c) => {
    requireToken(c.req.raw);
    // null: over the new-player limit, so no player was made. A normal answer: the app quietly plays on as a guest.
    const me = await resolvePlayer(c);
    if (!me) return json(null);
    // The app calls this once per open, and again when the player's date ends: a game_opened for analytics, and presence
    // for the friends list.
    ctxOf(c).waitUntil(track(c.env, whoOf(c.req.raw, me), "game_opened", {}));
    rememberOpened(c.env, ctxOf(c), c.req.raw, me);
    return json(await meResponse(c.env.DB, c.req.raw, me));
  })
  .get("/api/players/:code{[A-Z0-9]{6,7}}", limitIp("player-lookup"), async (c) => {
    const code = c.req.param("code");
    const profile = FRIEND_CODE_RE.test(code) ? await publicProfile(c.env.DB, code) : null;
    return profile ? json(profile) : error(404, "No player with that code.");
  })
  .post("/api/friends", player, limit("friend"), async (c) => {
    const { code } = parseBody(AddFriendRequest, await readJson(c.req.raw), ADD_FRIEND_INVALID);
    return json(await addFriend(c.env.DB, c.var.player!, code));
  })
  .delete("/api/friends/:code{[A-Z0-9]{6,7}}", player, limit("friend"), async (c) => {
    await removeFriend(c.env.DB, c.var.player!, c.req.param("code"));
    return json({ ok: true });
  });
