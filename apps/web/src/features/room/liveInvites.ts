import type { RoundsView, ViewInvite } from "@initle/core/client";

/**
 * Still holding a place: open and not yet timed out (`now` on the server's clock). The view only turns an invite
 * "expired" when something else changes in the room, so the clock is checked too.
 */
export function isInviteLive(invite: ViewInvite, now: number): boolean {
  return invite.status === "open" && invite.expiresAt > now;
}

export function liveInvites(view: RoundsView, now: number): ViewInvite[] {
  return view.invites.filter((invite) => isInviteLive(invite, now));
}
