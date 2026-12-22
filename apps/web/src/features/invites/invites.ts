// Live room invites (server: apps/server/src/rooms/invites.ts). Pushes bring them in; Home lists open ones too.
import { SECOND_MS, type MyInvite } from "@initle/core/client";
import { postRoom } from "../../shared/api/api";
import { call, callWithBody } from "../../shared/api/http";

type InviteAnswer = { room: string; status: string };

/** Create a room and invite these friends (friend codes) in one go. The caller owns the room. */
export const startRoom = (friends: string[]) => postRoom<{ code: string; invited: string[] }>({ invite: friends });

/** Invite friends into a room I'm seated in. Returns the friend codes actually invited. */
export const inviteToRoom = (code: string, friends: string[]) => callWithBody<{ invited: string[] }>(`/api/rooms/${encodeURIComponent(code)}/invites`, "POST", { friends });

export const myInvites = () => call<{ invites: MyInvite[] }>("/api/invites").then((r) => r.invites);

const answerInvite = (id: string, answer: "accept" | "decline") => call<InviteAnswer>(`/api/invites/${encodeURIComponent(id)}/${answer}`, { method: "POST" });

/** An expired invite still answers with its room ("expired"): the code works anyway. */
export const acceptInvite = (id: string) => answerInvite(id, "accept");
export const declineInvite = (id: string) => answerInvite(id, "decline");

/** "4m left", "30s left". */
export function timeLeft(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((expiresAt - now) / SECOND_MS));
  return seconds >= 60 ? `${Math.ceil(seconds / 60)}m left` : `${seconds}s left`;
}
