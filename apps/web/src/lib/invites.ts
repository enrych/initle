// Live room invites (server: apps/server/src/invites.ts). Pushes bring them in; Home lists open ones too.
import { call } from "./social";

export type MyInvite = { id: string; room: string; from: { id: string; name: string; avatar: string }; at: number; expiresAt: number };

/** Create a room and invite these friends (friend codes) in one go. The caller owns the room. */
export const startRoom = (friends: string[]) => call<{ code: string; invited: string[] }>("/api/rooms", { method: "POST", body: JSON.stringify({ invite: friends }) });

/** Invite friends into a room I'm seated in. Returns the friend codes actually invited. */
export const inviteToRoom = (code: string, friends: string[]) =>
  call<{ invited: string[] }>(`/api/rooms/${encodeURIComponent(code)}/invites`, { method: "POST", body: JSON.stringify({ friends }) });

export const myInvites = () => call<{ invites: MyInvite[] }>("/api/invites").then((r) => r.invites);

/** An expired invite still answers with its room ("expired"): the code works anyway. */
export const acceptInvite = (id: string) => call<{ room: string; status: string }>(`/api/invites/${encodeURIComponent(id)}/accept`, { method: "POST" });
export const declineInvite = (id: string) => call<{ room: string; status: string }>(`/api/invites/${encodeURIComponent(id)}/decline`, { method: "POST" });

/** "4m left", "30s left". */
export function timeLeft(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return s >= 60 ? `${Math.ceil(s / 60)}m left` : `${s}s left`;
}
