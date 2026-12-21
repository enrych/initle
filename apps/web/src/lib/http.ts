// The one way this app talks to its API: every request carries the D1 bookmark, the time zone and the platform;
// calls made as the player also carry the device token.
import { BOOKMARK_HEADER, currentBookmark, rememberBookmark } from "./bookmark";
import { getIdentity } from "./identity";
import { platform } from "./pwa";
import { browserTimeZone } from "./time";

// Header names the server reads (apps/server/src: social.ts, http.ts, analytics.ts, auth.ts).
export const TOKEN_HEADER = "x-initle-token";
const ZONE_HEADER = "x-time-zone";
const PLATFORM_HEADER = "x-initle-platform";
export const PAGE_HOST_HEADER = "x-initle-host";
export const PAGE_PROTO_HEADER = "x-initle-proto";

const OFFLINE_MESSAGE = "You seem to be offline.";
const TIMEOUT_MESSAGE = "The server is taking too long. Try again.";
/** How long a request may take before it fails: long enough for a slow phone network, short enough not to hang a button. */
const API_TIMEOUT_MS = 15_000;

/** A failed API call. `status` is null when the request never got an answer (offline, or too slow). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/**
 * `fetch` for /api, with the bookmark, time zone and platform headers, failing after API_TIMEOUT_MS (a TimeoutError);
 * keeps the newest bookmark it is sent.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  // A controller and a timer rather than AbortSignal.timeout, which iOS before 16 lacks.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("The request timed out.", "TimeoutError")), API_TIMEOUT_MS);
  try {
    const res = await fetch(path, { ...init, headers: buildHeaders(init.headers), signal: controller.signal });
    rememberBookmark(res.headers.get(BOOKMARK_HEADER));
    return res;
  } finally {
    clearTimeout(timer);
  }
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
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status);
  return body;
}

async function send(path: string, init: RequestInit | undefined): Promise<Response> {
  try {
    return await apiFetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch (e) {
    throw new ApiError(e instanceof Error && e.name === "TimeoutError" ? TIMEOUT_MESSAGE : OFFLINE_MESSAGE);
  }
}

export const authHeaders = (): Record<string, string> => ({ [TOKEN_HEADER]: getIdentity().token });

/** `request` as this device's player (its token). */
export const call = <T>(path: string, init?: RequestInit): Promise<T> => request<T>(path, { ...init, headers: { ...authHeaders(), ...(init?.headers ?? {}) } });

/** `call` with a JSON body. */
export const callWithBody = <T>(path: string, method: "POST" | "DELETE", body: unknown): Promise<T> => call<T>(path, { method, body: JSON.stringify(body) });

/** `path` with the query parameters that have a value. */
export function withQuery(path: string, params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, String(value));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
