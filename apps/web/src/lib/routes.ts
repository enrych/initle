// The app's page paths. public/sw.js and public/manifest.webmanifest repeat the ones they open.

export const ROUTES = {
  home: "/",
  room: "/r/:code",
  stage: "/stage/:code",
  daily: "/daily",
  solo: "/solo",
  privacy: "/privacy",
  play: "/play",
  friends: "/friends",
  friendInvite: "/f/:code",
  faceoff: "/faceoff",
  faceoffGame: "/faceoff/:id",
} as const;

const CODE_PARAM = ":code";

export const roomPath = (code: string) => ROUTES.room.replace(CODE_PARAM, code);
export const friendInvitePath = (code: string) => ROUTES.friendInvite.replace(CODE_PARAM, code);
