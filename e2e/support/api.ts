// The Worker's HTTP API as a device calls it.
//
// Each e2e person is a client of their own, as on the real site: a distinct CF-Connecting-IP. Without it every test
// shares one local IP (wrangler dev fills the header in) and runs into the per-IP limit on new accounts. Cloudflare's
// edge always sets this header itself; wrangler dev passes a client's value through.
import { AVATARS, FRIEND_CODE_RE, TOKEN_HEADER, type Me } from "@initle/core";
import { createHash, randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

export const CLIENT_IP_HEADER = "cf-connecting-ip";

/** A token the Worker signed: a JWT, three base64url parts. */
export const SIGNED_TOKEN_RE = /^[\w-]+\.[\w-]+\.[\w-]+$/;
export const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const AVATAR = AVATARS[0];

const ipFrom = (bytes: Uint8Array) => `10.${bytes[0]}.${bytes[1]}.${bytes[2]}`;
export const newClientIp = () => ipFrom(randomBytes(3));
/** A random IPv6 /64, as its four groups: the block one IPv6 customer holds. */
export const newIpv6Network = () => `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}`;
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

/**
 * Calls to the Worker at `baseURL` as one device: its token, IP and extra headers on every request. Like the app, it
 * keeps the player's token the Worker hands back, and its IP stays the one of the token it started with.
 */
export function apiClient(baseURL: string, { token: startToken, ip, headers = {} }: ApiClientOptions = {}) {
  const deviceHeaders: Record<string, string> = { "content-type": "application/json", ...headers };
  let token = startToken;
  const deviceIp = ip ?? (startToken ? ipForToken(startToken) : undefined);
  if (deviceIp) deviceHeaders[CLIENT_IP_HEADER] = deviceIp;
  const request = async (method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<ApiResponse> => {
    const res = await fetchAsDevice(baseURL + path, {
      ...init,
      method,
      headers: { ...deviceHeaders, ...(token ? { [TOKEN_HEADER]: token } : {}), ...(init.headers as Record<string, string> | undefined) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    token = res.headers.get(TOKEN_HEADER) ?? token;
    const text = await res.text();
    return { status: res.status, ok: res.ok, headers: res.headers, text, body: parseJson(text) };
  };
  return {
    /** The token the device holds now: the Worker's signed one once it has handed it over. */
    get token() {
      return token;
    },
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

export type ApiPlayer = { name: string; token: string; id: string; api: ApiClient; me: Me };

/** A player made over HTTP: a new device's profile, and the signed token the Worker handed it. */
export async function createPlayer(baseURL: string, name: string, options: Omit<ApiClientOptions, "token"> = {}): Promise<ApiPlayer> {
  const api = apiClient(baseURL, { ...options, token: newToken() });
  const me = okBody(await api.post("/api/me", { name, avatar: AVATAR }), `creating ${name}`);
  expect(me.id).toMatch(FRIEND_CODE_RE);
  expect(api.token, `${name}'s signed token`).toMatch(SIGNED_TOKEN_RE);
  return { name, token: api.token!, id: me.id, api, me };
}
