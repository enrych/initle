// Back from Google sign-in, the server's redirect carries the result as `?google=<result>`. Until the page has adopted
// the signed-in player, nothing may send this device's old profile to the server.

const GOOGLE_RESULT_PARAM = "google";

export const GOOGLE_SIGNED_IN = "ok";
/** Signing in would merge this device's guest, which has progress: the player is asked first. */
export const GOOGLE_CONFIRM = "confirm";

export const isReturningFromGoogle = () => new URLSearchParams(location.search).has(GOOGLE_RESULT_PARAM);

/** The `?google=` result on this page, or null when not coming back from Google. */
export const readGoogleResult = () => new URLSearchParams(location.search).get(GOOGLE_RESULT_PARAM);

/** Drops `?google=` from the address bar, keeping the rest of the page's URL and history state. */
export function clearGoogleResult() {
  const url = new URL(location.href);
  url.searchParams.delete(GOOGLE_RESULT_PARAM);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
}
