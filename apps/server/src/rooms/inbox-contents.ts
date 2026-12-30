// What a player's invite inbox holds, and its rules: one invite per room, the newest first, each until it leaves, and
// the last push from each inviter while it still caps the next one.
import { LONGEST_IDLE_TTL_MS, MINUTE_MS } from "@initle/core";

/** An open invite into a room, from the player `inviterId` (players.id). */
export type InboxInvite = { id: string; room: string; inviterId: number; sentAt: number };
/** An invite as it arrives: `pushed` when the invitee is sent a push for it. */
export type ArrivingInvite = Omit<InboxInvite, "sentAt"> & { pushed: boolean };
/** When each inviter (players.id) last pushed this player, while that push still caps the next. */
type PushedAt = Record<number, number>;
export type InboxContents = { invites: InboxInvite[]; pushedAt: PushedAt };

export const EMPTY_INBOX: InboxContents = { invites: [], pushedAt: {} };

/**
 * At most one invite push per inviter and friend in this window. Friending is one-sided, so anyone with a friend code
 * could otherwise buzz someone with room after room. The invite itself still shows in the app.
 */
export const PUSH_GAP_MS = 10 * MINUTE_MS;
/** Invites held at most: a friend inviting room after room pushes the oldest out. */
const MAX_HELD = 20;
/**
 * A room tells the inbox when it ends. If that message is lost, the invite still goes once its room can no longer be
 * alive with nobody in it. A room still played past that loses its older invites; they only ever back up the message.
 */
const INVITE_BACKSTOP_MS = LONGEST_IDLE_TTL_MS;

/** The inbox with `invite` in it, newest first, replacing any earlier invite into the same room. */
export function withInvite(inbox: InboxContents, invite: ArrivingInvite, now: number): InboxContents {
  const { pushed, ...held } = invite;
  const others = inbox.invites.filter((i) => i.room !== invite.room);
  const invites = [{ ...held, sentAt: now }, ...others].slice(0, MAX_HELD);
  const pushedAt = pushed ? { ...inbox.pushedAt, [invite.inviterId]: now } : inbox.pushedAt;
  return { invites, pushedAt };
}

export const withoutInvite = (inbox: InboxContents, id: string): InboxContents => ({ ...inbox, invites: inbox.invites.filter((i) => i.id !== id) });

export function isPushDue(inbox: InboxContents, inviterId: number, now: number): boolean {
  const last = inbox.pushedAt[inviterId];
  return last === undefined || now >= last + PUSH_GAP_MS;
}

/** The inbox without the invites past their backstop and the pushes past their gap. */
export function withoutExpired(inbox: InboxContents, now: number): InboxContents {
  const invites = inbox.invites.filter((i) => now < i.sentAt + INVITE_BACKSTOP_MS);
  const pushedAt = Object.fromEntries(Object.entries(inbox.pushedAt).filter(([, at]) => now < at + PUSH_GAP_MS));
  return { invites, pushedAt };
}

/** When the next invite or push in the inbox expires; null when it is empty. */
export function nextExpiry(inbox: InboxContents): number | null {
  const expiries = [...inbox.invites.map((i) => i.sentAt + INVITE_BACKSTOP_MS), ...Object.values(inbox.pushedAt).map((at) => at + PUSH_GAP_MS)];
  return expiries.length === 0 ? null : Math.min(...expiries);
}
