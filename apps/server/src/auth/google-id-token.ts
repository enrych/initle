// The ID token Google's token endpoint returns, read into the account id and profile we keep. It comes straight from
// Google over TLS, so its signature needn't be checked; its claims are still checked strictly here, the one place they
// enter. A profile claim that fails its check is dropped, not a failed sign-in.
import { fromB64url, fromUtf8 } from "@initle/core";
import type { IdentityProfile } from "./identity-profile";

export type GoogleAccount = { subject: string; profile: IdentityProfile };

type Claims = { iss?: unknown; aud?: unknown; sub?: unknown; exp?: unknown; email?: unknown; email_verified?: unknown; name?: unknown; picture?: unknown };

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const SUBJECT = /^[\x21-\x7e]{1,255}$/;
/** The longest address SMTP can deliver to (RFC 5321). */
const EMAIL_MAX_LENGTH = 254;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const NAME_MAX_LENGTH = 200;
const CONTROL_CHARACTER = /\p{Cc}/u;
const PICTURE_URL_MAX_LENGTH = 2048;
/** Google serves profile photos from this host and its subdomains (lh3.googleusercontent.com). */
const PICTURE_HOST = "googleusercontent.com";

/** The account in `idToken` if it is a current token for this app (`clientId`) from Google; else null. */
export function readGoogleIdToken(idToken: unknown, clientId: string, now: number): GoogleAccount | null {
  const claims = readClaims(idToken);
  if (!claims || !isForThisApp(claims, clientId, now)) return null;
  if (typeof claims.sub !== "string" || !SUBJECT.test(claims.sub)) return null;
  return { subject: claims.sub, profile: readProfile(claims) };
}

function readClaims(idToken: unknown): Claims | null {
  const payload = typeof idToken === "string" ? idToken.split(".")[1] : undefined;
  if (!payload) return null;
  try {
    const claims: unknown = JSON.parse(fromUtf8(fromB64url(payload)));
    return claims && typeof claims === "object" ? (claims as Claims) : null;
  } catch {
    return null;
  }
}

function isForThisApp(claims: Claims, clientId: string, now: number): boolean {
  if (claims.aud !== clientId || typeof claims.iss !== "string" || !ISSUERS.includes(claims.iss)) return false;
  return typeof claims.exp === "number" && claims.exp * 1000 >= now;
}

function readProfile(claims: Claims): IdentityProfile {
  return { email: readVerifiedEmail(claims), name: readName(claims.name), pictureUrl: readPictureUrl(claims.picture) };
}

/** An address Google hasn't verified may not be the player's: not kept. */
function readVerifiedEmail(claims: Claims): string | null {
  if (claims.email_verified !== true || typeof claims.email !== "string") return null;
  return claims.email.length <= EMAIL_MAX_LENGTH && EMAIL.test(claims.email) ? claims.email : null;
}

function readName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > NAME_MAX_LENGTH || CONTROL_CHARACTER.test(trimmed)) return null;
  return trimmed;
}

function readPictureUrl(picture: unknown): string | null {
  if (typeof picture !== "string" || picture.length > PICTURE_URL_MAX_LENGTH || !URL.canParse(picture)) return null;
  const url = new URL(picture);
  const isGoogleHost = url.hostname === PICTURE_HOST || url.hostname.endsWith(`.${PICTURE_HOST}`);
  return url.protocol === "https:" && isGoogleHost && url.href.length <= PICTURE_URL_MAX_LENGTH ? url.href : null;
}
