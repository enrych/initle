// A player's avatar as everyone sees it. What a player picks (the profile request, the room's join message,
// `players.avatar`) is always an emoji from AVATARS; which of the two kinds others then see is decided on the server
// alone (apps/server/src/players/avatar.ts).

export type Avatar =
  | { kind: "emoji"; emoji: string }
  /** The photo of the player's sign-in. `emoji`: the one they picked, shown when the photo doesn't load. */
  | { kind: "photo"; photoUrl: string; emoji: string };

export const emojiAvatar = (emoji: string): Avatar => ({ kind: "emoji", emoji });

/**
 * The only host an avatar's photo is loaded from, subdomains included (Google serves profile photos from
 * lh3.googleusercontent.com). A sign-in's photo URL is kept only when it is on it (apps/server/src/auth/google-id-token.ts),
 * and the site's Content-Security-Policy lets images load from nowhere else (apps/web/public/_headers, which
 * apps/web/test/headers.test.ts holds to this).
 */
export const AVATAR_PHOTO_HOST = "googleusercontent.com";
