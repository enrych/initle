// A player's avatar is the photo of their Google sign-in when they have one (`photoUrl` in every response and room
// view that shows a player; null: none), else their name's initials, which the app draws.

/**
 * The only host an avatar's photo is loaded from: where Google serves profile photos. Not the rest of
 * googleusercontent.com, which serves what anyone uploads to other Google products. A sign-in's photo URL is kept only
 * when it is on this host (apps/server/src/auth/google-id-token.ts), and the site's Content-Security-Policy lets images
 * load from nowhere else (apps/web/public/_headers, which apps/web/test/headers.test.ts holds to this). A photo
 * anywhere else doesn't load, and the avatar shows the initials.
 */
export const AVATAR_PHOTO_HOST = "lh3.googleusercontent.com";
