import { SOCKET_ROLE_PARAM, SocketRole } from "@initle/core";

/** The role this connect asks for: the stage screen names itself in the URL; every other socket is a player's. */
export function socketRole(connect: Request): SocketRole {
  return new URL(connect.url).searchParams.get(SOCKET_ROLE_PARAM) === SocketRole.STAGE ? SocketRole.STAGE : SocketRole.PLAYER;
}
