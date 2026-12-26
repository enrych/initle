// Who a sign-in belongs to, as the provider says: kept on the identity for the account. The email and the name are
// never sent to the app; the photo's URL is, only as the player's avatar (players/avatar.ts). None of it goes to
// analytics or the logs.
import type { SignInProvider } from "@initle/core";
import { and, eq, identities } from "@initle/db";
import { database } from "@initle/db/d1";
import { publishShownPlayerChange } from "../players/events";

/** Each part null when the provider gave none we could trust. */
export type IdentityProfile = { email: string | null; name: string | null; pictureUrl: string | null };

/** Replace the stored profile of a saved sign-in with what the provider gave this time, cleared parts included. */
export async function saveIdentityProfile(db: D1Database, provider: SignInProvider, subject: string, profile: IdentityProfile) {
  await database(db)
    .update(identities)
    .set({ email: profile.email, name: profile.name, picture_url: profile.pictureUrl })
    .where(and(eq(identities.provider, provider), eq(identities.subject, subject)));
  // The photo is the player's avatar on the boards.
  publishShownPlayerChange();
}
