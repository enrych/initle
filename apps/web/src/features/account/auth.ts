// Signing in keeps an Initle player (name, avatar, friends, streaks, scores) on any device. Google is the only
// provider today; adding one is a server module plus an entry in PROVIDERS.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER, type AccountStatus, type Me, type PendingSignIn, type SignInProvider } from "@initle/core/client";
import { useEffect } from "react";
import { createExternalStore, useExternalStore } from "../../shared/storage/external-store";
import { GOOGLE_CONFIRM, GOOGLE_SIGNED_IN, clearGoogleResult, readGoogleResult } from "../../shared/player/google-return";
import { ApiError, call } from "../../shared/api/http";
import { resetIdentity, saveIdentity } from "../../shared/player/identity";
import { ensureProfile, forgetPlayer, rememberPlayerFromServer } from "../../shared/player/player";
import { currentSubscription, pushEndpoint, syncPush } from "../notifications";
import { store } from "../../shared/storage/storage";


export const PROVIDERS: Record<SignInProvider, { label: string }> = {
  google: { label: "Google" },
};

const ACCOUNT_KEY = "initle:account";
/** sessionStorage: the page sign-in started from. */
const RETURN_KEY = "initle:auth-return";

/** Last known status, so the profile button can show it at once. */
const account = createExternalStore<AccountStatus | null>(store.get<AccountStatus | null>(ACCOUNT_KEY, null));

async function loadAccountStatus(): Promise<AccountStatus> {
  await ensureProfile();
  const status = await call<AccountStatus>("/api/account").catch(() => {
    throw new ApiError("Couldn't load your account.");
  });
  store.set(ACCOUNT_KEY, status);
  account.set(status);
  return status;
}

/** The account status, refreshed in the background; re-renders when it changes anywhere. */
export function useAccount(): AccountStatus | null {
  useEffect(() => {
    // The cached status stays on screen.
    loadAccountStatus().catch(() => {});
  }, []);
  return useExternalStore(account);
}

/** The user dismissed a browser prompt: not an error worth showing. */
export const isCancel = (e: unknown) => e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

export const isSignedIn = (status: AccountStatus | null) => (status?.providers.length ?? 0) > 0;

/** Google refuses to sign people in inside the browsers built into apps like Instagram or TikTok. */
const isInAppBrowser = () => /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|Line\/|Snapchat|; wv\)/i.test(navigator.userAgent);

type GoogleFailure = "denied" | "expired" | "failed";
const GOOGLE_ERRORS: Record<GoogleFailure, string> = {
  denied: "Google sign-in was cancelled.",
  expired: "That took too long. Try again.",
  failed: "Couldn't sign in with Google. Try again.",
};

/**
 * Leave for Google. A Google account used before switches this device to that player; a new one is saved
 * to the player this device has now. Comes back to the current page.
 */
export async function startGoogle(): Promise<void> {
  if (isInAppBrowser()) throw new ApiError("Open Initle in Safari or Chrome to use Google.");
  await ensureProfile();
  sessionStorage.setItem(RETURN_KEY, location.pathname + location.search);
  const { url } = await postWithPageOrigin<{ url: string }>("/api/auth/google/start");
  location.assign(url);
  // The page is navigating away: keep the button busy.
  await new Promise(() => {});
}

export type SignedIn = { ok: true; me: Me; returnTo: string | null };
type GoogleOutcome = SignedIn | { ok: false; message: string } | { ok: false; pending: PendingSignIn };

/**
 * Back from Google? Reads (and removes) the `?google=` result. On success this device's player is fetched
 * and adopted, so call this before anything that sends the local name to the server. A sign-in that would merge this
 * device's guest comes back `pending`: nothing changed yet, and confirmGoogle or cancelGoogle answers it.
 * `returnTo` is the page sign-in started from.
 */
export async function finishGoogle(): Promise<GoogleOutcome | null> {
  const result = readGoogleResult();
  if (!result) return null;
  if (result === GOOGLE_CONFIRM) return loadPendingSignIn();
  if (result !== GOOGLE_SIGNED_IN) return failGoogle(result);
  // The server has already signed this device in: it takes the token of the player it now is, then that player.
  // Until we have the new player, nothing may send this device's old name, so on failure keep `?google=ok` and
  // stop: "Try again" (a reload) retries.
  await takeSignedInToken();
  const signedIn = await adoptSignedInPlayer();
  clearGoogleResult();
  return signedIn;
}

async function loadPendingSignIn(): Promise<GoogleOutcome> {
  const pending = await call<PendingSignIn>("/api/auth/google/pending").catch(() => null);
  if (!pending) return failGoogle("expired");
  clearGoogleResult();
  return { ok: false, pending };
}

/** Merge and sign in: the server merges this device's guest into the account and hands back its token; then this device plays as it. */
export async function confirmGoogle(): Promise<SignedIn> {
  await postWithPageOrigin("/api/auth/google/confirm");
  return adoptSignedInPlayer();
}

/** Stay a guest: the pending sign-in is dropped and nothing is saved. */
export async function cancelGoogle(): Promise<void> {
  sessionStorage.removeItem(RETURN_KEY);
  await postWithPageOrigin("/api/auth/google/cancel");
}

async function adoptSignedInPlayer(): Promise<SignedIn> {
  const me = adoptPlayer(await loadSignedInPlayer());
  // The next page load saves the subscription again.
  syncPush().catch(() => {});
  const returnTo = takeReturnPath();
  // The cached status stays on screen.
  loadAccountStatus().catch(() => {});
  return { ok: true, me, returnTo };
}

function failGoogle(result: string): GoogleOutcome {
  clearGoogleResult();
  sessionStorage.removeItem(RETURN_KEY);
  return { ok: false, message: GOOGLE_ERRORS[result as GoogleFailure] ?? GOOGLE_ERRORS.failed };
}

const SIGNED_IN_NOT_LOADED = "Signed in with Google, but couldn't load your profile. Check your connection and try again.";

/** The token of the player this device is now, which the server kept for it from Google's return (http.ts keeps it). */
async function takeSignedInToken(): Promise<void> {
  await postWithPageOrigin("/api/auth/google/finish").catch(() => {
    throw new ApiError(SIGNED_IN_NOT_LOADED);
  });
}

function loadSignedInPlayer(): Promise<Me> {
  return call<Me>("/api/me").catch(() => {
    throw new ApiError(SIGNED_IN_NOT_LOADED);
  });
}

/** This device now plays as `me`: adopt their name and emoji so nothing overwrites them. */
function adoptPlayer(me: Me): Me {
  saveIdentity({ name: me.name, avatar: me.avatar.emoji });
  rememberPlayerFromServer(me);
  return me;
}

/** The page sign-in started from, once; only a path on this site (never another origin). */
function takeReturnPath(): string | null {
  const returnTo = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : null;
}

/**
 * This device forgets the player and starts again as a new guest. The player stays saved.
 * The server drops this browser's push subscription from the player; if notifications are on, the next
 * page load saves it again for the new guest (initPush).
 */
export async function signOut(): Promise<void> {
  const endpoint = await pushEndpoint();
  await postWithPageOrigin("/api/auth/signout", endpoint ? { endpoint } : {});
  resetIdentity();
  forgetPlayer();
  store.remove(ACCOUNT_KEY);
  account.set(null);
}

/**
 * Delete this account and everything the server keeps for it, then wipe this device: every key of this app
 * (name, settings, the last room), the push subscription, the tab's D1 bookmark, and a brand-new
 * token. The caller reloads, so the app (and any room socket in this tab) starts again as a new guest.
 */
export async function deleteAccount(): Promise<void> {
  await call("/api/me", { method: "DELETE" });
  // The server already dropped it.
  await (await currentSubscription())?.unsubscribe().catch(() => {});
  store.removeAll();
  clearSessionStorage();
  forgetPlayer();
  resetIdentity();
  account.set(null);
}

function clearSessionStorage() {
  try {
    sessionStorage.clear();
  } catch {
    // Storage blocked: nothing kept there.
  }
}

/** POST as this player, with the page's host and protocol (the server builds sign-in redirects from them). */
const postWithPageOrigin = <T>(path: string, body: unknown = {}): Promise<T> =>
  call<T>(path, { method: "POST", headers: { [PAGE_HOST_HEADER]: location.host, [PAGE_PROTO_HEADER]: location.protocol }, body: JSON.stringify(body) });
