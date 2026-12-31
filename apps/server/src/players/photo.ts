// A player's photo: that of their Google sign-in, when they have one. The app shows it as their avatar, else their
// name's initials. Every query that shows a player reads photoColumns, and every response and room seat sends it as
// `photoUrl`. The photo's URL is the only part of a sign-in's profile that leaves the server (auth/identity-profile.ts).
import { QueryBuilder, alias, and, eq, identities, isNotNull, type players, sql } from "@initle/db";
import type { playersAsP } from "./player";

type PlayersTable = typeof players | typeof playersAsP;

/** The photo of a player's sign-in; null: none. */
export type PlayerPhoto = { photo_url: string | null };

/** A PlayerPhoto as a query reads it from `table`: players, under the name that query gives it. */
export const photoColumns = (table: PlayersTable) => ({ photo_url: sql<string | null>`${signInPhotoUrl(table)}` });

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
