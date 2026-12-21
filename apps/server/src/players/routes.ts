import { FRIEND_CODE_RE, type Me } from "@initle/core";
import { Hono } from "hono";
import { track } from "../analytics/analytics";
import { readDailyRecord } from "../daily/record";
import { whoOf } from "../analytics/who";
import { respondToError } from "../platform/errors";
import { parseBody, readJson } from "../platform/request";
import { ctxOf, error, json } from "../platform/responses";
import { addFriend, removeFriend } from "./friends";
import { type Player, liveStreak, playerToday } from "./player";
import { deleteAccount, publicProfile, rememberOpened, saveProfile } from "./players";
import { ADD_FRIEND_INVALID, AddFriendRequest, PROFILE_INVALID, ProfileRequest } from "./requests";
import { type PlayerEnv, limit, mayCreate, player, requireToken, resolvePlayer } from "./resolve-player";

/** The player as the app keeps it, with their Daily record. */
const meResponse = async (db: D1Database, p: Player, today: number): Promise<Me> => ({
  id: p.friend_code,
  name: p.name,
  avatar: p.avatar,
  hidden: !p.show_on_leaderboard,
  reminders: p.streak_reminders === 1,
  streak: liveStreak(p, today),
  best: p.best_streak,
  daily: await readDailyRecord(db, p.id, today),
});

export const players = new Hono<PlayerEnv>()
  .onError(respondToError)
  // create: false: a player is made only once the name checks out (saveProfile).
  .post("/api/me", limit("profile", { create: false }), async (c) => {
    const token = requireToken(c.req.raw);
    const input = parseBody(ProfileRequest, await readJson(c.req.raw), PROFILE_INVALID);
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
    requireToken(c.req.raw);
    // null: over the new-player limit, so no player was made. A normal answer: the app quietly plays on as a guest.
    const me = await resolvePlayer(c.env, c.req.raw, c.var.player);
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
    const { code } = parseBody(AddFriendRequest, await readJson(c.req.raw), ADD_FRIEND_INVALID);
    return json(await addFriend(c.env.DB, c.var.player!, code));
  })
  .delete("/api/friends/:code{[A-Z0-9]{6,7}}", player, limit("friend"), async (c) => {
    await removeFriend(c.env.DB, c.var.player!, c.req.param("code"));
    return json({ ok: true });
  });
