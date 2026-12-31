// The one way this app talks to its API: every request carries the D1 bookmark, the time zone and the platform;
// calls made as the player also carry the player's token, and keep the one the server hands back.
import { BOOKMARK_HEADER, PLATFORM_HEADER, TOKEN_HEADER, ZONE_HEADER, type ApiErrorBody, type ApiErrorCode } from "@initle/core/client";
import { currentBookmark, rememberBookmark } from "./bookmark";
import { adoptToken, getIdentity, hasServerToken } from "../player/identity";
import { platform } from "../pwa/pwa";
import { browserTimeZone } from "../time/time";

const OFFLINE_MESSAGE = "You seem to be offline.";
const TIMEOUT_MESSAGE = "The server is taking too long. Try again.";
/** How long a request may take before it fails: long enough for a slow phone network, short enough not to hang a button. */
const API_TIMEOUT_MS = 15_000;

/** A failed API call. `status` is null when the request never got an answer (offline, or too slow). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly code: ApiErrorCode | null = null,
  ) {
    super(message);
  }
}

/**
 * `fetch` for /api, with the bookmark, time zone and platform headers, failing after API_TIMEOUT_MS (a TimeoutError);
 * keeps the newest bookmark it is sent, and the player's token the server hands back.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  // A controller and a timer rather than AbortSignal.timeout, which iOS before 16 lacks.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("The request timed out.", "TimeoutError")), API_TIMEOUT_MS);
  try {
    const headers = buildHeaders(init.headers);
    const res = await fetch(path, { ...init, headers, signal: controller.signal });
    rememberBookmark(res.headers.get(BOOKMARK_HEADER));
    keepHandedToken(headers.get(TOKEN_HEADER), res.headers.get(TOKEN_HEADER));
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function keepHandedToken(sent: string | null, handed: string | null) {
  if (sent && handed) adoptToken(sent, handed);
}

function buildHeaders(given: HeadersInit | undefined): Headers {
  const headers = new Headers(given);
  const bookmark = currentBookmark();
  if (bookmark) headers.set(BOOKMARK_HEADER, bookmark);
  // The server's "today" for this player is their local date.
  const zone = browserTimeZone();
  if (zone) headers.set(ZONE_HEADER, zone);
  headers.set(PLATFORM_HEADER, platform());
  return headers;
}

/** A JSON request to the API. Throws an ApiError when offline or on an error status (with the server's message). */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  const body = (await res.json().catch(() => ({}))) as T & Partial<ApiErrorBody>;
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.code ?? null);
  return body;
}

async function send(path: string, init: RequestInit | undefined): Promise<Response> {
  try {
    return await apiFetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch (e) {
    throw new ApiError(e instanceof Error && e.name === "TimeoutError" ? TIMEOUT_MESSAGE : OFFLINE_MESSAGE);
  }
}

const authHeaders = (): Record<string, string> => ({ [TOKEN_HEADER]: getIdentity().token });

/**
 * The call a device without a signed token is waiting on: the server makes a player for each call it gets with the
 * device's own token, so only one goes until it hands back the player's.
 */
let firstCall: Promise<unknown> | null = null;

/** `request` as this device's player (its token). */
export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  while (!hasServerToken() && firstCall) await firstCall.catch(() => {});
  const sent = sendAsPlayer<T>(path, init);
  if (hasServerToken()) return sent;
  firstCall = sent;
  try {
    return await sent;
  } finally {
    if (firstCall === sent) firstCall = null;
  }
}

const sendAsPlayer = <T>(path: string, init?: RequestInit): Promise<T> => request<T>(path, { ...init, headers: { ...authHeaders(), ...(init?.headers ?? {}) } });

/** `call` with a JSON body. */
export const callWithBody = <T>(path: string, method: "POST" | "DELETE", body: unknown): Promise<T> => call<T>(path, { method, body: JSON.stringify(body) });
