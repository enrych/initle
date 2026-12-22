// The app's page paths. public/sw.js and public/manifest.webmanifest repeat the ones they open.

export const ROUTES = {
  home: "/",
  room: "/r/:code",
  stage: "/stage/:code",
  daily: "/daily",
  solo: "/solo",
  privacy: "/privacy",
  about: "/about",
  play: "/play",
  friends: "/friends",
  friendInvite: "/f/:code",
  faceoff: "/faceoff",
  faceoffGame: "/faceoff/:id",
} as const;

const CODE_PARAM = ":code";

/** A room's page; from an invite, the invite rides along so the room can accept it once seated. */
export function roomPath(code: string, inviteId?: string | null): string {
  const path = ROUTES.room.replace(CODE_PARAM, code);
  return inviteId ? `${path}?invite=${inviteId}` : path;
}

export const stagePath = (code: string) => ROUTES.stage.replace(CODE_PARAM, code);
export const friendInvitePath = (code: string) => ROUTES.friendInvite.replace(CODE_PARAM, code);
