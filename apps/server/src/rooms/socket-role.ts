// The role a room socket connects in: a player's phone, which takes a seat by joining, or the stage screen (a TV or
// laptop), which is shown the room and holds no seat.
import type { IpAction } from "../platform/rate-limits";

export type SocketRole = "player" | "stage";

const ROLE_PARAM = "role";

/** The role this connect asks for: the stage screen names itself in the URL; every other socket is a player's. */
export function socketRole(connect: Request): SocketRole {
  return new URL(connect.url).searchParams.get(ROLE_PARAM) === "stage" ? "stage" : "player";
}

/** Each role's own budget of connects per IP. */
export const CONNECT_LIMITS = { player: "player-socket", stage: "stage-socket" } as const satisfies Record<SocketRole, IpAction>;
