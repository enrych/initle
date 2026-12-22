import type { View } from "@initle/core/client";

type RoomInvite = View["invites"][number];

/**
 * Still holding a place: open and not yet timed out (`now` on the server's clock). The view only turns an invite
 * "expired" when something else changes in the room, so the clock is checked too.
 */
export function isInviteLive(invite: RoomInvite, now: number): boolean {
  return invite.status === "open" && invite.expiresAt > now;
}

export function liveInvites(view: View, now: number): RoomInvite[] {
  return view.invites.filter((invite) => isInviteLive(invite, now));
}
