// Sign in with Google (sign-in.ts holds what every provider shares).
// We ask Google only for `openid` and store only its opaque user id (`sub`): no email, name or photo.
import { MINUTE_MS, fromB64url, fromUtf8, randomHex, readSignedJson, sha256Hex, signJson, timingSafeEqual } from "@initle/core";
import { alias } from "../analytics/analytics";
import { TtlCache } from "../platform/ttl-cache";
import { type Merge, pageOrigin, signInWith } from "./sign-in";
import { writesPaused } from "../platform/maintenance";

type GoogleEnv = Pick<
  Env,
  "DB" | "PRODUCTION_HOST" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GOOGLE_AUTH_URL" | "GOOGLE_TOKEN_URL" | "POSTHOG_KEY" | "POSTHOG_HOST" | "PROGRESS_SECRET" | "MAINTENANCE"
>;
/** What the app is told when the browser comes back (`/friends?google=...`). */
type Result = "ok" | "denied" | "expired" | "failed";
/**
 * A sign-in in flight, kept in the browser as a signed cookie: `g` marks it
 * as this kind of signed value, `h` the device token's hash, `n` the one-time state sent to Google, `o` the page's
 * origin, `e` when it expires. Signed with PROGRESS_SECRET, so it can't be forged or edited.
 */
type State = { g: 1; h: string; n: string; o: string; e: number };

const STATE_TTL_MS = 5 * MINUTE_MS;
/** Signed for this purpose only (core macInput), so it can never pass as a progress token or the other way round. */
const STATE_PURPOSE = "google-state";
const HEX32 = /^[0-9a-f]{32}$/;

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
/** Google answers in well under a second: past this the sign-in ends "failed" rather than hold the page. */
const TOKEN_EXCHANGE_TIMEOUT_MS = 5_000;

function config(env: GoogleEnv) {
  // Without PRODUCTION_HOST there is no origin we can trust to send the browser back to, so sign-in is off.
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.PRODUCTION_HOST) return null;
  return {
    production: `https://${env.PRODUCTION_HOST}`,
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    authUrl: env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token",
  };
}

export const googleEnabled = (env: GoogleEnv) => config(env) !== null;

/**
 * Where Google sends the browser back, and where we send it after: the real site, or this computer
 * while developing. Never a host the request merely claims (anyone can register initle.<name>.workers.dev).
 */
function siteOrigin(raw: string, production: string): string {
  try {
    const url = new URL(raw);
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return url.origin;
  } catch {
    // Not a URL: the production origin below.
  }
  return production;
}

// Over https the __Host- prefix stops any other *.enry.ch site from planting this cookie.
const cookieName = (origin: string) => (origin.startsWith("https:") ? "__Host-initle_g" : "initle_g");
const cookie = (value: string, origin: string, maxAge: number) =>
  `${cookieName(origin)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;

const redirectUri = (origin: string) => `${origin}/api/auth/google/callback`;

/**
 * Begin a sign-in for this device. The signed state cookie remembers which device asked (by token hash) and lives
 * only in this browser, so a link started on one browser can't be finished on another. Google gets only its nonce.
 */
export async function googleStart(env: GoogleEnv, req: Request, token: string, secret: string): Promise<{ url: string; cookie: string }> {
  const cfg = config(env)!;
  const origin = siteOrigin(pageOrigin(req, env.PRODUCTION_HOST), cfg.production);
  const nonce = randomHex(16);
  const state: State = { g: 1, h: await sha256Hex(token), n: nonce, o: origin, e: Date.now() + STATE_TTL_MS };
  const url = new URL(cfg.authUrl);
  url.search = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri(origin), response_type: "code", scope: "openid", state: nonce, prompt: "select_account" }).toString();
  return { url: url.toString(), cookie: cookie(await signJson(secret, state, STATE_PURPOSE), origin, STATE_TTL_MS / 1000) };
}

/**
 * States this isolate has seen finish, until they expire. With no table, single use rests on: the callback
 * clearing the cookie, Google's code working once, and this list (per isolate). Only a state that passed every
 * check is burned, so a return without the cookie (another browser) can't spoil the real one.
 */
const usedStates = new TtlCache<string, true>({ ttlMs: STATE_TTL_MS, maxEntries: 10_000 });

/** Mark this state used; false when it already was. */
function burn(nonce: string): boolean {
  if (usedStates.get(nonce)) return false;
  usedStates.set(nonce, true);
  return true;
}

/**
 * The sign-in this browser started, if its signed cookie is genuine, under the name its origin uses (over https only
 * `__Host-initle_g`), for `nonce`, unexpired and unused.
 */
async function readState(env: GoogleEnv, req: Request, nonce: string): Promise<State | null> {
  if (!HEX32.test(nonce)) return null;
  for (const [, name, raw] of req.headers.get("cookie")?.matchAll(/(?:^|;\s*)((?:__Host-)?initle_g)=([\w.-]+)/g) ?? []) {
    const s = (await readSignedJson(env.PROGRESS_SECRET, raw, STATE_PURPOSE)) as Partial<State> | undefined;
    if (!s || typeof s !== "object" || s.g !== 1 || typeof s.n !== "string" || typeof s.h !== "string" || typeof s.o !== "string") continue;
    if (name !== cookieName(s.o) || !timingSafeEqual(s.n, nonce)) continue;
    if (typeof s.e !== "number" || s.e < Date.now()) return null;
    return burn(nonce) ? (s as State) : null;
  }
  return null;
}

/** Swap the code for an ID token (straight from Google over TLS, so its signature needn't be checked) and read the user id. */
async function googleUserId(cfg: NonNullable<ReturnType<typeof config>>, code: string, origin: string): Promise<string | null> {
  try {
    const res = await fetch(cfg.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
      body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri(origin), grant_type: "authorization_code" }),
    });
    if (!res.ok) return null;
    const { id_token } = (await res.json()) as { id_token?: unknown };
    const part = typeof id_token === "string" ? id_token.split(".")[1] : undefined;
    if (!part) return null;
    const claims = JSON.parse(fromUtf8(fromB64url(part))) as { iss?: unknown; aud?: unknown; sub?: unknown; exp?: unknown };
    if (claims.aud !== cfg.clientId || typeof claims.iss !== "string" || !ISSUERS.includes(claims.iss)) return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
    return typeof claims.sub === "string" && /^[\x21-\x7e]{1,255}$/.test(claims.sub) ? claims.sub : null;
  } catch (e) {
    console.warn("Google sign-in: reading the ID token failed", e);
    return null;
  }
}

async function finish(env: GoogleEnv, url: URL, state: State | null): Promise<Result | { result: Result; merge?: Merge | null }> {
  const cfg = config(env)!;
  if (!state) return "expired";
  if (url.searchParams.get("error")) return "denied";
  const code = url.searchParams.get("code");
  // Writes paused (maintenance.ts): signing in would save to the database.
  if (!code || writesPaused(env)) return "failed";
  const sub = await googleUserId(cfg, code, state.o);
  if (!sub) return "failed";

  return signInWith(env.DB, "google", sub, state.h);
}

/** Google sent the browser back. Always ends in a redirect to the Friends page with the outcome. */
export async function googleCallback(env: GoogleEnv, req: Request, url: URL, ctx: ExecutionContext): Promise<Response> {
  const state = await readState(env, req, url.searchParams.get("state") ?? "");
  const origin = siteOrigin(state?.o ?? pageOrigin(req, env.PRODUCTION_HOST), config(env)!.production);
  let result: Result;
  try {
    const done = await finish(env, url, state);
    result = typeof done === "string" ? done : done.result;
    // A guest joined an existing account: analytics merges the guest's history into it.
    if (typeof done !== "string" && done.merge) ctx.waitUntil(alias(env, done.merge));
  } catch (e) {
    console.error(e);
    result = "failed";
  }
  return new Response(null, {
    status: 302,
    headers: { location: `${origin}/friends?google=${result}`, "set-cookie": cookie("", origin, 0), "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
