// Who a sign-in belongs to, as the provider says: kept on the identity for the account. The email and the name are
// never sent to the app; the photo's URL is, only as the player's avatar (players/avatar.ts). None of it goes to
// analytics or the logs.
import type { SignInProvider } from "@initle/core";
import { and, eq, identities } from "@initle/db";
import { database } from "@initle/db/d1";
import { publishShownPlayerChange } from "../players/events";

/** Each part null when the provider gave none we could trust. */
export type IdentityProfile = { email: string | null; name: string | null; pictureUrl: string | null };

/**
 * Replace the stored profile of a saved sign-in with what the provider gave this time, cleared parts included. A photo
 * that changed is a change to how the player is shown: the photo is their avatar.
 */
export async function saveIdentityProfile(db: D1Database, provider: SignInProvider, subject: string, profile: IdentityProfile) {
  const orm = database(db);
  const isThisSignIn = and(eq(identities.provider, provider), eq(identities.subject, subject));
  const [[before]] = await orm.batch([
    orm.select({ picture_url: identities.picture_url }).from(identities).where(isThisSignIn),
    orm.update(identities).set({ email: profile.email, name: profile.name, picture_url: profile.pictureUrl }).where(isThisSignIn),
  ]);
  if (before && before.picture_url !== profile.pictureUrl) publishShownPlayerChange();
}
