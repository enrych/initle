// Room invites: a player invites friends into a live room. The invitee's inbox keeps the invite (for their Home list
// and accept/decline), the Room keeps it for the lobby, and Web Push tells the friend.
import { INVITE_TTL_MS, type InviteStatus, type InviteTarget, type MyInvite, emojiAvatar, randomHex } from "@initle/core";
import { getServerByName } from "partyserver";
import { and, eq, friends, inArray, players, pushSubscriptions } from "@initle/db";
import { database } from "@initle/db/d1";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { avatarColumns, avatarOf } from "../players/avatar";
import type { Player } from "../players/player";
import { sendPush, validEndpoint } from "../push/push";
import type { InboxInvite } from "./inbox-contents";
import { inviteInbox } from "./invite-inbox";

/** A room holds 10, so at most 9 others per call. */
export const MAX_INVITES = 9;
const INVITE_PUSH_BODY = "Tap to join the game.";
/** "X is in! Join now" is stale after 2 minutes. */
const JOINED_TTL_SEC = 120;
export const NO_SUCH_INVITE = "No such invite.";
/** The invite's answer. */
export type InviteAnswer = Exclude<InviteStatus, "open">;

const inviteId = () => randomHex(10);
export const INVITE_ID_RE = /^[0-9a-f]{20}$/;

/**
 * The friends behind these friend codes, each with a fresh invite id and whether the invite will push them.
 * Throws unless every one is my friend.
 */
export async function inviteTargets(env: Env, me: Player, friendCodes: string[]): Promise<InviteTarget[]> {
  const codes = [...new Set(friendCodes)];
  if (codes.length === 0) return [];
  const rows = await database(env.DB)
    .select({ id: players.id, account_id: players.account_id, friend_code: players.friend_code, name: players.name, emoji: players.avatar })
    .from(friends)
    .innerJoin(players, eq(players.id, friends.friend_id))
    .where(and(eq(friends.player_id, me.id), inArray(players.friend_code, codes)));
  const byCode = new Map(rows.map((r) => [r.friend_code, r]));
  if (codes.some((c) => !byCode.has(c))) throw new HttpError(400, "You can only invite friends.");
  const notify = await willPush(env, me, [...byCode.values()]);
  return codes.map((c) => {
    const f = byCode.get(c)!;
    // Their emoji, never their photo: the lobby shows an invite to everyone in the room and on its stage screen,
    // whether or not the friend ever comes. Their photo is there once they take a seat.
    return { id: inviteId(), accountId: f.account_id, friendId: f.friend_code, name: f.name, avatar: emojiAvatar(f.emoji), notified: notify.has(f.id) };
  });
}

/**
 * Which of these friends (players.id) an invite from me would push now: the server can send pushes, the friend has a
 * browser subscribed, and their inbox has had no push from me in its push gap. Decided here, before the Room records
 * the invite, so the lobby can say "Notified ✓" (only this yes/no leaves the server, nothing about devices).
 */
async function willPush(env: Env, me: Player, friendsInvited: { id: number; account_id: string }[]): Promise<Set<number>> {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return new Set();
  const subscribed = await findSubscribedPlayers(env, friendsInvited.map((f) => f.id));
  const due = new Set<number>();
  await Promise.all(
    friendsInvited
      .filter((f) => subscribed.has(f.id))
      .map(async (f) => {
        if (await inviteInbox(env, f.account_id).isPushDue(me.id)) due.add(f.id);
      }),
  );
  return due;
}

/** Which of these players have a browser subscribed that a push can reach. */
async function findSubscribedPlayers(env: Env, playerIds: number[]): Promise<Set<number>> {
  const subs = await database(env.DB)
    .select({ id: pushSubscriptions.player_id, endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.player_id, playerIds));
  // sendPush never sends to (and drops) an endpoint outside the allowlist, so it doesn't count.
  return new Set(subs.filter((r) => validEndpoint(env, r.endpoint)).map((r) => r.id));
}

/**
 * Put the invites the Room accepted in each friend's inbox and push the friends marked `notified` (by inviteTargets).
 * Pushes run after the response, best effort: a push service can still fail after the lobby said "Notified ✓".
 */
export async function recordInvites(env: Env, ctx: ExecutionContext, me: Player, room: string, added: InviteTarget[]) {
  await Promise.all(added.map((t) => inviteInbox(env, t.accountId).receive({ id: t.id, room, inviterId: me.id, pushed: t.notified === true })));
  for (const t of added) {
    if (!t.notified) continue;
    const msg = { kind: "invite" as const, room, inviteId: t.id, title: `${me.name} invited you to play Initle`, body: INVITE_PUSH_BODY };
    ctx.waitUntil(sendPush(env, t.accountId, msg, INVITE_TTL_MS / 1000));
  }
}

/** `POST /api/rooms/:code/invites`: a seated player invites friends. Returns the friend codes invited. */
export async function inviteToRoom(env: Env, ctx: ExecutionContext, me: Player, token: string, room: string, friendCodes: string[]): Promise<string[]> {
  const targets = await inviteTargets(env, me, friendCodes);
  const stub = await getServerByName(env.Room, room);
  if (!(await stub.status()).exists) throw new HttpError(404, "That room doesn't exist.");
  if (targets.length === 0) return [];
  // The Room checks the token holds a seat, skips friends already here or invited, and caps the room.
  const res = await stub.addInvites(token, targets, { accountId: me.account_id, friendId: me.friend_code });
  if (res.error) throw new HttpError(400, res.error);
  const added = targets.filter((t) => res.added.includes(t.id));
  await recordInvites(env, ctx, me, room, added);
  return added.map((t) => t.friendId);
}

/** `GET /api/invites`: my open invites, newest first. One from a player who has since left the game isn't shown. */
export async function listInvites(env: Env, me: Player): Promise<MyInvite[]> {
  const invites = await inviteInbox(env, me.account_id).listInvites();
  if (invites.length === 0) return [];
  const inviters = await findInviters(env, invites);
  return invites.flatMap((i) => {
    const from = inviters.get(i.inviterId);
    return from ? [{ id: i.id, room: i.room, from, at: i.sentAt }] : [];
  });
}

/** The players who sent these invites, as an invite shows them, by players.id. */
async function findInviters(env: Env, invites: InboxInvite[]): Promise<Map<number, MyInvite["from"]>> {
  const rows = await database(env.DB)
    .select({ id: players.id, friend_code: players.friend_code, name: players.name, ...avatarColumns(players) })
    .from(players)
    .where(inArray(players.id, [...new Set(invites.map((i) => i.inviterId))]));
  return new Map(rows.map((r) => [r.id, { id: r.friend_code, name: r.name, avatar: avatarOf(r) }]));
}

/**
 * Accept or decline one of my invites: it leaves my inbox, and the Room's lobby shows the answer. Accepting tells the
 * inviter "X is in" when they have no socket in the room.
 */
export async function answerInvite(env: Env, ctx: ExecutionContext, me: Player, id: string, status: InviteAnswer) {
  const invite = await inviteInbox(env, me.account_id).takeInvite(id);
  if (!invite) throw new HttpError(404, NO_SUCH_INVITE);
  // The inbox already let the invite go: if the Room can't be told, the lobby just misses it (and no "X is in" push).
  const r = await (await getServerByName(env.Room, invite.room)).setInviteStatus(id, status).catch((e) => {
    logFailure("setInviteStatus", e);
    return null;
  });
  if (status === "accepted" && r?.inviterAccountId && !r.inviterConnected) {
    const msg = { kind: "joined" as const, room: invite.room, inviteId: id, title: `${me.name} is in! Join now`, body: "Tap to jump into the room." };
    ctx.waitUntil(sendPush(env, r.inviterAccountId, msg, JOINED_TTL_SEC));
  }
  return { room: invite.room, status };
}
