// A player's avatar as everyone sees it: the photo of their sign-in when they have one and show it, else the emoji they
// picked. The rule is written here only: every query that shows a player reads avatarColumns, and every response and
// room seat builds its avatar with avatarOf. The photo's URL is the only part of a sign-in's profile that leaves the
// server (auth/identity-profile.ts), and only inside an avatar.
import type { Avatar } from "@initle/core";
import { QueryBuilder, alias, and, eq, identities, isNotNull, type players, sql } from "@initle/db";
import type { playersAsP } from "./player";

type PlayersTable = typeof players | typeof playersAsP;

/**
 * What an avatar is built from. `emoji`: the one the player picked, which the `players` table and the app's requests
 * call `avatar`; on the server that word is only ever an Avatar. `photo_url`: the photo of their sign-in, whether or
 * not they show it; null: none.
 */
export type AvatarSource = { emoji: string; show_photo: number; photo_url: string | null };

/** An AvatarSource as a query reads it from `table`: players, under the name that query gives it. */
export const avatarColumns = (table: PlayersTable) => ({ emoji: table.avatar, show_photo: table.show_photo, photo_url: sql<string | null>`${signInPhotoUrl(table)}` });

export function avatarOf(source: AvatarSource): Avatar {
  if (source.show_photo === 1 && source.photo_url !== null) return { kind: "photo", photoUrl: source.photo_url, emoji: source.emoji };
  return { kind: "emoji", emoji: source.emoji };
}

/** A player can save several sign-ins: the photo is that of the one saved first that has one, so saving another never changes it. */
function signInPhotoUrl(table: PlayersTable) {
  const signIn = alias(identities, "photo_sign_in");
  return new QueryBuilder()
    .select({ picture_url: signIn.picture_url })
    .from(signIn)
    .where(and(eq(signIn.player_id, table.id), isNotNull(signIn.picture_url)))
    .orderBy(signIn.created_at, signIn.subject)
    .limit(1);
}
