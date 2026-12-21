// Room invites: a player invites friends into a live room. D1 keeps the invite (for the invitee's
// Home list and accept/decline), the Room keeps it for the lobby, and Web Push tells the friend.
import { DAY_MS, INVITE_TTL_MS, MINUTE_MS, type InviteTarget, randomHex } from "@initle/core";
import { getServerByName } from "partyserver";
import type { RoomStatus } from "./room";
import { type Pack, getPacks, packName } from "../catalogue/puzzles";
import { HttpError } from "../platform/errors";
import { placeholders } from "../platform/sql";
import { type Player, FRIEND_CODE_RE } from "../players/player";
import { sendPush, validEndpoint } from "../push/push";

/** A room holds 10, so at most 9 others per call. */
export const MAX_INVITES = 9;
/** "X is in! Join now" is stale after 2 minutes. */
const JOINED_TTL_SEC = 120;
/**
 * At most one invite push per inviter and friend in this window. Friending is one-sided, so anyone with a
 * friend code could otherwise buzz someone with room after room. The invite itself still shows in the app.
 */
const PUSH_GAP_MS = 10 * MINUTE_MS;
/** Invites are kept for a day, then purged (opportunistically, on the next write). */
const KEEP_INVITES_MS = DAY_MS;
/** Open invites listed at most. */
const MAX_LISTED = 20;
const OPEN = "open";
/** The invite's answer as stored. */
export type InviteAnswer = "accepted" | "declined";

const inviteId = () => randomHex(10);
export const INVITE_ID_RE = /^[0-9a-f]{20}$/;

/**
 * The friends behind `raw` (friend codes), each with a fresh invite id and whether the invite will push them.
 * Throws unless every one is my friend.
 */
export async function inviteTargets(env: Env, me: Player, raw: unknown): Promise<InviteTarget[]> {
  const db = env.DB;
  if (!Array.isArray(raw) || raw.length > MAX_INVITES || !raw.every((c) => typeof c === "string" && FRIEND_CODE_RE.test(c)))
    throw new HttpError(400, `Pick up to ${MAX_INVITES} friends.`);
  const codes = [...new Set(raw as string[])];
  if (codes.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT p.id, p.account_id, p.friend_code, p.name, p.avatar FROM friends f JOIN players p ON p.id = f.friend_id
        WHERE f.player_id = ? AND p.friend_code IN (${placeholders(codes.length)})`,
    )
    .bind(me.id, ...codes)
    .all<{ id: number; account_id: string; friend_code: string; name: string; avatar: string }>();
  const byCode = new Map((results ?? []).map((r) => [r.friend_code, r]));
  if (codes.some((c) => !byCode.has(c))) throw new HttpError(400, "You can only invite friends.");
  const notify = await willPush(env, me, [...byCode.values()].map((f) => f.id));
  return codes.map((c) => {
    const f = byCode.get(c)!;
    return { id: inviteId(), accountId: f.account_id, friendId: f.friend_code, name: f.name, avatar: f.avatar, notified: notify.has(f.id) };
  });
}

/**
 * Which of `friendIds` an invite from me would push now: the server can send pushes, the friend has a browser
 * subscribed, and I haven't invited them in the last PUSH_GAP_MS. Decided here, before the Room records the
 * invite, so the lobby can say "Notified ✓" (only this yes/no leaves the server, nothing about devices).
 */
async function willPush(env: Env, me: Player, friendIds: number[]): Promise<Set<number>> {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return new Set();
  const marks = placeholders(friendIds.length);
  const [subs, recent] = await env.DB.batch<{ id: number; endpoint?: string }>([
    env.DB.prepare(`SELECT player_id AS id, endpoint FROM push_subscriptions WHERE player_id IN (${marks})`).bind(...friendIds),
    env.DB.prepare(`SELECT DISTINCT invitee_id AS id FROM room_invites WHERE inviter_id = ? AND created_at >= ? AND invitee_id IN (${marks})`).bind(
      me.id,
      Date.now() - PUSH_GAP_MS,
      ...friendIds,
    ),
  ]);
  const capped = new Set((recent!.results ?? []).map((r) => r.id));
  // sendPush never sends to (and drops) an endpoint outside the allowlist, so it doesn't count.
  return new Set((subs!.results ?? []).filter((r) => validEndpoint(env, r.endpoint) && !capped.has(r.id)).map((r) => r.id));
}

/** "Race · 2 min · Idioms" or "Classic · 8 rounds". */
function gameLine(s: Pick<RoomStatus, "mode" | "raceMs" | "rounds" | "packs">, all: Pack[]): string {
  if (s.mode === "race") {
    const packs = s.packs.map((id) => packName(all, id)).join(", ");
    return `Race · ${Math.round(s.raceMs / MINUTE_MS)} min${packs ? ` · ${packs}` : ""}`;
  }
  return `Classic · ${s.rounds} rounds`;
}

/**
 * Store the invites the Room accepted and push the friends marked `notified` (by inviteTargets). Pushes run
 * after the response, best effort: a push service can still fail after the lobby said "Notified ✓".
 */
export async function recordInvites(env: Env, ctx: ExecutionContext, me: Player, room: string, added: InviteTarget[]) {
  if (added.length === 0) return;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM room_invites WHERE created_at < ?").bind(now - KEEP_INVITES_MS),
    ...added.map((t) =>
      env.DB.prepare("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, status, created_at) SELECT ?, ?, ?, id, ?, ? FROM players WHERE account_id = ?").bind(t.id, room, me.id, OPEN, now, t.accountId),
    ),
  ]);
  // The room and invites exist by now: a failed status read only loses the game details.
  let body = "Tap to join the game.";
  try {
    body = gameLine(await (await getServerByName(env.Room, room)).status(), await getPacks(env.DB));
  } catch (e) {
    console.error("invite status", e);
  }
  for (const t of added) {
    if (!t.notified) continue;
    const msg = { kind: "invite" as const, room, inviteId: t.id, title: `${me.name} invited you to play Initle`, body };
    ctx.waitUntil(sendPush(env, t.accountId, msg, INVITE_TTL_MS / 1000));
  }
}

/** `POST /api/rooms/:code/invites`: a seated player invites friends. Returns the friend codes invited. */
export async function inviteToRoom(env: Env, ctx: ExecutionContext, me: Player, token: string, room: string, raw: unknown): Promise<string[]> {
  const targets = await inviteTargets(env, me, raw);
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

/** `GET /api/invites`: my open invites into rooms that still exist, newest first. */
export async function listInvites(env: Env, me: Player) {
  const { results } = await env.DB.prepare(
    `SELECT i.id, i.room_code AS room, i.created_at, p.friend_code AS from_id, p.name, p.avatar FROM room_invites i JOIN players p ON p.id = i.inviter_id
     WHERE i.invitee_id = ? AND i.status = ? AND i.created_at >= ? ORDER BY i.created_at DESC LIMIT ?`,
  )
    .bind(me.id, OPEN, Date.now() - INVITE_TTL_MS, MAX_LISTED)
    .all<{ id: string; room: string; created_at: number; from_id: string; name: string; avatar: string }>();
  const rows = results ?? [];
  const rooms = [...new Set(rows.map((r) => r.room))];
  const live = new Set<string>();
  await Promise.all(rooms.map(async (code) => (await (await getServerByName(env.Room, code)).status()).exists && live.add(code)));
  return rows
    .filter((r) => live.has(r.room))
    .map((r) => ({ id: r.id, room: r.room, from: { id: r.from_id, name: r.name, avatar: r.avatar }, at: r.created_at, expiresAt: r.created_at + INVITE_TTL_MS }));
}

/**
 * Accept or decline one of my invites. Only an open, unexpired invite changes: an expired or already
 * answered one still answers with its room, because the room code works anyway (the client joins if
 * there's space). Accepting tells the inviter "X is in" when they have no socket in the room.
 */
export async function answerInvite(env: Env, ctx: ExecutionContext, me: Player, id: string, status: InviteAnswer) {
  const row = await env.DB.prepare("SELECT room_code AS room, invitee_id, status FROM room_invites WHERE id = ?").bind(id).first<{ room: string; invitee_id: number; status: string }>();
  if (!row || row.invitee_id !== me.id) throw new HttpError(404, "No such invite.");
  // One conditional write, so two taps (or the notification and the page) can't both count.
  const res = await env.DB.prepare("UPDATE room_invites SET status = ? WHERE id = ? AND invitee_id = ? AND status = ? AND created_at >= ?")
    .bind(status, id, me.id, OPEN, Date.now() - INVITE_TTL_MS)
    .run();
  if (!res.meta.changes) return { room: row.room, status: row.status === OPEN ? "expired" : row.status };

  // D1 already holds the answer: if the Room can't be told, the lobby just misses it (and no "X is in" push).
  const r = await (await getServerByName(env.Room, row.room)).setInviteStatus(id, status).catch((e) => {
    console.error("setInviteStatus", e);
    return null;
  });
  if (status === "accepted" && r?.inviterAccountId && !r.inviterConnected) {
    const msg = { kind: "joined" as const, room: row.room, inviteId: id, title: `${me.name} is in! Join now`, body: "Tap to jump into the room." };
    ctx.waitUntil(sendPush(env, r.inviterAccountId, msg, JOINED_TTL_SEC));
  }
  return { room: row.room, status };
}
