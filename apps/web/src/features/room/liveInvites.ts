import type { View } from "@initle/core/client";
import { useEffect, useState } from "react";

type RoomInvite = View["invites"][number];

const NOW_TICK_MS = 15_000;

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

/** The clock, ticking every 15 s while `on` (invite time left). */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}
