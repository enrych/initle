// The Worker's HTTP API as a device calls it.
//
// Each e2e person is a client of their own, as on the real site: a distinct CF-Connecting-IP. Without it every test
// shares one local IP (wrangler dev fills the header in) and runs into the per-IP limit on new accounts. Cloudflare's
// edge always sets this header itself; wrangler dev passes a client's value through.
import { AVATARS, CONFIG } from "@initle/core";
import { createHash, randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

// The server's contract (apps/server/src/social.ts, analytics.ts).
export const TOKEN_HEADER = "x-initle-token";
export const PLATFORM_HEADER = "x-initle-platform";
export const CLIENT_IP_HEADER = "cf-connecting-ip";

export const FRIEND_CODE_RE = /^[A-Z0-9]{6,7}$/;
export const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const AVATAR = AVATARS[0];
/** A guess that matches no word of any puzzle. */
export const WRONG_GUESS = "qqq zzz";

const ipFrom = (bytes: Uint8Array) => `10.${bytes[0]}.${bytes[1]}.${bytes[2]}`;
export const newClientIp = () => ipFrom(randomBytes(3));
/** The client IP of the device holding `token`: stable for that token. */
export const ipForToken = (token: string) => ipFrom(createHash("sha256").update(token).digest());
export const newToken = () => randomBytes(16).toString("hex");

/** Node's fetch as the device holding the request's token: from that device's own IP, unless the request names one. */
export const fetchAsDevice: typeof fetch = (input, init = {}) => {
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  const token = headers.get(TOKEN_HEADER);
  if (!token || headers.has(CLIENT_IP_HEADER)) return fetch(input, init);
  headers.set(CLIENT_IP_HEADER, ipForToken(token));
  return fetch(input, { ...init, headers });
};

export type ApiResponse = { status: number; ok: boolean; headers: Headers; text: string; body: any };
export type ApiClientOptions = { token?: string; ip?: string; headers?: Record<string, string> };

/** Calls to the Worker at `baseURL` as one device: its token, IP and extra headers on every request. */
export function apiClient(baseURL: string, { token, ip, headers = {} }: ApiClientOptions = {}) {
  const deviceHeaders: Record<string, string> = { "content-type": "application/json", ...headers };
  if (token) deviceHeaders[TOKEN_HEADER] = token;
  if (ip) deviceHeaders[CLIENT_IP_HEADER] = ip;
  const request = async (method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<ApiResponse> => {
    const res = await fetchAsDevice(baseURL + path, {
      ...init,
      method,
      headers: { ...deviceHeaders, ...(init.headers as Record<string, string> | undefined) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, headers: res.headers, text, body: parseJson(text) };
  };
  return {
    token,
    get: (path: string, init?: RequestInit) => request("GET", path, undefined, init),
    post: (path: string, body?: unknown, init?: RequestInit) => request("POST", path, body, init),
    delete: (path: string, body?: unknown) => request("DELETE", path, body),
  };
}
export type ApiClient = ReturnType<typeof apiClient>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The response's body, failing the test (with the response) unless it is 2xx. */
export function okBody(res: ApiResponse, what: string) {
  expect(res.status, `${what}: ${res.text}`).toBeLessThan(300);
  return res.body;
}

export type ApiPlayer = { name: string; token: string; id: string; api: ApiClient; me: { id: string; name: string; avatar: string } };

/** A player made over HTTP: a fresh token and its profile. */
export async function createPlayer(baseURL: string, name: string, options: Omit<ApiClientOptions, "token"> = {}): Promise<ApiPlayer> {
  const token = newToken();
  const api = apiClient(baseURL, { ...options, token });
  const me = okBody(await api.post("/api/me", { name, avatar: AVATAR }), `creating ${name}`);
  expect(me.id).toMatch(FRIEND_CODE_RE);
  return { name, token, id: me.id, api, me };
}

/** Today's Daily number and answer, learnt the way a player would: a throwaway device fails it. */
export async function learnTodaysAnswer(baseURL: string): Promise<{ day: number; answer: string }> {
  const api = apiClient(baseURL, { token: newToken() });
  const { day } = okBody(await api.get("/api/daily"), "today's Daily");
  let result = okBody(await api.post("/api/daily/guess", { day, guess: WRONG_GUESS }), "a wrong guess");
  for (let stage = 1; !result.done && stage < CONFIG.STAGES; stage++) {
    result = okBody(await api.post("/api/daily/guess", { day, guess: `${WRONG_GUESS} ${stage}`, progress: result.progress }), "a wrong guess");
  }
  expect(result.answer, `failing today's Daily: ${JSON.stringify(result)}`).toEqual(expect.any(String));
  return { day, answer: result.answer };
}
