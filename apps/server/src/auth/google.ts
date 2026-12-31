// Sign in with Google (sign-in.ts holds what every provider shares).
// We ask Google for `openid email profile` and keep its opaque user id (`sub`), which the sign-in is keyed on, plus the
// verified email, name and photo URL from the same ID token (no extra call), refreshed on every sign-in.
import { MINUTE_MS, type PendingSignIn, TOKEN_HEADER, randomHex, readSignedJson, signJson, timingSafeEqual } from "@initle/core";
import { alias } from "../analytics/analytics";
import { TtlCache } from "../platform/ttl-cache";
import { type GoogleAccount, readGoogleIdToken } from "./google-id-token";
import { type IdentityProfile, saveIdentityProfile } from "./identity-profile";
import { type SignInOutcome, confirmSignIn, describePendingSignIn, pageOrigin, signInWith } from "./sign-in";
import { HttpError } from "../platform/errors";
import { logFailure, logWarning } from "../platform/log";
import { writesPaused } from "../platform/maintenance";
import { requireSignInSecret } from "./sign-in-secret";
import type { Player } from "../players/player";
import { TokenKind, readPlayerToken, requirePlayerTokenSecret, signPlayerToken } from "../players/player-token";

type GoogleEnv = Pick<
  Env,
  "DB" | "PRODUCTION_HOST" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GOOGLE_AUTH_URL" | "GOOGLE_TOKEN_URL" | "POSTHOG_KEY" | "POSTHOG_HOST" | "PROGRESS_SECRET" | "PLAYER_TOKEN_SECRET" | "MAINTENANCE"
>;
/** What the app is told when the browser comes back (`/friends?google=...`); "confirm": asks before merging its guest. */
type Result = "ok" | "confirm" | "denied" | "expired" | "failed";
/**
 * A sign-in in flight, kept in the browser as a signed cookie: `g` marks it
 * as this kind of signed value, `a` the account id of the player the device had, `n` the one-time state sent to
 * Google, `o` the page's origin, `e` when it expires. Signed with PROGRESS_SECRET, so it can't be forged or edited.
 */
type State = { g: 1; a: string; n: string; o: string; e: number };

/**
 * A Google sign-in waiting for the player's yes (it would merge this device's guest, which has progress), kept in the
 * browser as a signed cookie: `s` the Google user id, `p` the profile read from Google's ID token (saved on
 * confirming), `u` the guest player it merges, which only that guest's own token may answer for, `n` a one-time id,
 * `o` the page's origin, `e` when it expires. Signed by the server, so the profile is Google's, never the client's.
 * Nothing is saved until confirmed.
 */
type Pending = { s: string; p: IdentityProfile; u: number; n: string; o: string; e: number };

const STATE_TTL_MS = 5 * MINUTE_MS;
const PENDING_TTL_MS = 10 * MINUTE_MS;
/** How long the token of the player signed into waits for the page to take it (googleFinish). */
const SIGNED_IN_TTL_MS = 5 * MINUTE_MS;
const PENDING_PURPOSE = "google-pending";
const PENDING_EXPIRED = "That took too long. Sign in again.";
/** Each cookie is signed for its own purpose (core signJson), so one can never pass as the other. */
const STATE_PURPOSE = "google-state";
const HEX32 = /^[0-9a-f]{32}$/;

/** The OAuth consent screen in Google Cloud must list the same scopes. */
const SCOPES = "openid email profile";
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

const STATE_COOKIE = "initle_g";
const PENDING_COOKIE = "initle_gp";
const SIGNED_IN_COOKIE = "initle_gt";
// Over https the __Host- prefix stops any other *.enry.ch site from planting these cookies.
const cookieName = (origin: string, name = STATE_COOKIE) => (origin.startsWith("https:") ? `__Host-${name}` : name);
const cookie = (value: string, origin: string, maxAge: number, name = STATE_COOKIE) =>
  `${cookieName(origin, name)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;

const redirectUri = (origin: string) => `${origin}/api/auth/google/callback`;

/**
 * Begin a sign-in for this device, which plays as the player with account id `accountId`. The signed state cookie
 * remembers that player and lives only in this browser, so a link started on one browser can't be finished on
 * another. Google gets only its nonce.
 */
export async function googleStart(env: GoogleEnv, req: Request, accountId: string, secret: string): Promise<{ url: string; cookie: string }> {
  const cfg = config(env)!;
  const origin = siteOrigin(pageOrigin(req, env.PRODUCTION_HOST), cfg.production);
  const nonce = randomHex(16);
  const state: State = { g: 1, a: accountId, n: nonce, o: origin, e: Date.now() + STATE_TTL_MS };
  const url = new URL(cfg.authUrl);
  url.search = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri(origin), response_type: "code", scope: SCOPES, state: nonce, prompt: "select_account" }).toString();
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
    if (!s || typeof s !== "object" || s.g !== 1 || typeof s.n !== "string" || typeof s.a !== "string" || typeof s.o !== "string") continue;
    if (name !== cookieName(s.o) || !timingSafeEqual(s.n, nonce)) continue;
    if (typeof s.e !== "number" || s.e < Date.now()) return null;
    return burn(nonce) ? (s as State) : null;
  }
  return null;
}

/** Swap the code for an ID token and read the account from it. */
async function fetchGoogleAccount(cfg: NonNullable<ReturnType<typeof config>>, code: string, origin: string): Promise<GoogleAccount | null> {
  try {
    const res = await fetch(cfg.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
      body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri(origin), grant_type: "authorization_code" }),
    });
    if (!res.ok) return null;
    const { id_token } = (await res.json()) as { id_token?: unknown };
    return readGoogleIdToken(id_token, cfg.clientId, Date.now());
  } catch (e) {
    logWarning("Google sign-in: the token exchange failed", e);
    return null;
  }
}

/** A sign-in that reached the database: the Google account, and what signing in did. */
type Finished = { account: GoogleAccount; outcome: SignInOutcome };

async function finish(env: GoogleEnv, url: URL, state: State | null): Promise<Result | Finished> {
  const cfg = config(env)!;
  if (!state) return "expired";
  if (url.searchParams.get("error")) return "denied";
  const code = url.searchParams.get("code");
  // Writes paused (maintenance.ts): signing in would save to the database.
  if (!code || writesPaused(env)) return "failed";
  const account = await fetchGoogleAccount(cfg, code, state.o);
  if (!account) return "failed";
  const outcome = await signInWith(env.DB, "google", account.subject, state.a);
  if (outcome.result === "ok") await saveIdentityProfile(env.DB, "google", account.subject, account.profile);
  return { account, outcome };
}

/**
 * Google sent the browser back. Always ends in a redirect to the Friends page with the outcome. When signing in would
 * merge a guest with progress, nothing is saved yet: a pending cookie holds the sign-in until the player answers.
 */
export async function googleCallback(env: GoogleEnv, req: Request, url: URL, ctx: ExecutionContext): Promise<Response> {
  const state = await readState(env, req, url.searchParams.get("state") ?? "");
  const origin = siteOrigin(state?.o ?? pageOrigin(req, env.PRODUCTION_HOST), config(env)!.production);
  const headers = new Headers({ "set-cookie": cookie("", origin, 0), "cache-control": "no-store", "referrer-policy": "no-referrer" });
  let result: Result;
  try {
    const done = await finish(env, url, state);
    result = typeof done === "string" ? done : done.outcome.result;
    if (typeof done !== "string" && state) await followUp(env, ctx, done, state, headers);
  } catch (e) {
    logFailure("Google sign-in failed", e);
    result = "failed";
  }
  headers.set("location", `${origin}/friends?google=${result}`);
  return new Response(null, { status: 302, headers });
}

/**
 * Signed in: the page takes the token of the player it now is from a cookie (googleFinish), and analytics merges a
 * guest's history into the account it joined. A merge to confirm: the pending cookie.
 */
async function followUp(env: GoogleEnv, ctx: ExecutionContext, { account, outcome }: Finished, state: State, headers: Headers) {
  if (outcome.result === "ok") {
    const token = await signPlayerToken(requirePlayerTokenSecret(env), outcome.accountId);
    headers.append("set-cookie", cookie(token, state.o, SIGNED_IN_TTL_MS / 1000, SIGNED_IN_COOKIE));
    if (outcome.merge) ctx.waitUntil(alias(env, outcome.merge));
  }
  if (outcome.result !== "confirm") return;
  const pending: Pending = { s: account.subject, p: account.profile, u: outcome.guestId, n: randomHex(16), o: state.o, e: Date.now() + PENDING_TTL_MS };
  headers.append("set-cookie", cookie(await signJson(requireSignInSecret(env), pending, PENDING_PURPOSE), state.o, PENDING_TTL_MS / 1000, PENDING_COOKIE));
}

/**
 * The page back from Google signed in takes the token of the player it now is, once: the callback, a page load,
 * could only leave it in a cookie. Answers without a token when there is none (taken already, or expired).
 */
export async function googleFinish(env: GoogleEnv, req: Request): Promise<Response> {
  const origin = siteOrigin(pageOrigin(req, env.PRODUCTION_HOST), config(env)!.production);
  const headers = new Headers({ "set-cookie": cookie("", origin, 0, SIGNED_IN_COOKIE) });
  const token = await readSignedInToken(env, req, origin);
  if (token) headers.set(TOKEN_HEADER, token);
  return Response.json({ ok: true }, { headers });
}

/** The token the callback left in this browser's cookie, under the name `origin` uses, if this server signed it for a player. */
async function readSignedInToken(env: GoogleEnv, req: Request, origin: string): Promise<string | null> {
  const secret = requirePlayerTokenSecret(env);
  for (const [, name, raw] of req.headers.get("cookie")?.matchAll(/(?:^|;\s*)((?:__Host-)?initle_gt)=([\w.-]+)/g) ?? []) {
    if (name !== cookieName(origin, SIGNED_IN_COOKIE) || !raw) continue;
    if ((await readPlayerToken(secret, raw)).kind === TokenKind.ACCOUNT) return raw;
  }
  return null;
}

/** The sign-in waiting for this device's answer: the account and the friends that would move. A 410 when there is none. */
export async function googlePending(env: GoogleEnv, req: Request, me: Player): Promise<PendingSignIn> {
  const pending = await readPending(env, req, me);
  const described = pending && (await describePendingSignIn(env.DB, "google", pending.s, pending.u));
  if (!described) throw new HttpError(410, PENDING_EXPIRED);
  return described;
}

/**
 * Merge and sign in: completes the pending sign-in, once. A 410 when it expired, was used or cancelled, belongs to
 * another device, or no longer applies (the device left that guest). The pending cookie is cleared either way.
 */
export async function googleConfirm(env: GoogleEnv, req: Request, me: Player, ctx: ExecutionContext): Promise<Response> {
  const pending = await readPending(env, req, me);
  if (!pending || !burnPending(pending.n)) throw new HttpError(410, PENDING_EXPIRED);
  const outcome = await confirmSignIn(env.DB, "google", pending.s, me.account_id);
  if (outcome.result !== "ok") throw new HttpError(410, PENDING_EXPIRED);
  await saveIdentityProfile(env.DB, "google", pending.s, pending.p);
  if (outcome.merge) ctx.waitUntil(alias(env, outcome.merge));
  const token = await signPlayerToken(requirePlayerTokenSecret(env), outcome.accountId);
  return Response.json({ ok: true }, { headers: { "set-cookie": clearPending(req, env), [TOKEN_HEADER]: token } });
}

/** Cancel: the device stays its guest and nothing is saved; the pending sign-in can't be confirmed any more. */
export async function googleCancel(env: GoogleEnv, req: Request, me: Player): Promise<Response> {
  const pending = await readPending(env, req, me);
  if (pending) burnPending(pending.n);
  return Response.json({ ok: true }, { headers: { "set-cookie": clearPending(req, env) } });
}

const clearPending = (req: Request, env: GoogleEnv) => cookie("", siteOrigin(pageOrigin(req, env.PRODUCTION_HOST), config(env)!.production), 0, PENDING_COOKIE);

/**
 * Pending sign-ins confirmed or cancelled in this isolate, until they expire. Single use also rests on the database:
 * a confirmation applies only while the device is still on the guest it names, which merging deletes.
 */
const usedPendings = new TtlCache<string, true>({ ttlMs: PENDING_TTL_MS, maxEntries: 10_000 });

/** Mark this pending sign-in used; false when it already was. */
function burnPending(nonce: string): boolean {
  if (usedPendings.get(nonce)) return false;
  usedPendings.set(nonce, true);
  return true;
}

/** This browser's pending sign-in, if its signed cookie is genuine, for the guest `me` is, unexpired and unused. */
async function readPending(env: GoogleEnv, req: Request, me: Player): Promise<Pending | null> {
  for (const [, name, raw] of req.headers.get("cookie")?.matchAll(/(?:^|;\s*)((?:__Host-)?initle_gp)=([\w.-]+)/g) ?? []) {
    const p = (await readSignedJson(env.PROGRESS_SECRET, raw, PENDING_PURPOSE)) as Partial<Pending> | undefined;
    if (!p || typeof p !== "object" || typeof p.s !== "string" || typeof p.p !== "object" || p.p === null || typeof p.u !== "number" || typeof p.n !== "string" || typeof p.o !== "string") continue;
    if (name !== cookieName(p.o, PENDING_COOKIE) || p.u !== me.id) continue;
    if (typeof p.e !== "number" || p.e < Date.now() || usedPendings.get(p.n)) return null;
    return p as Pending;
  }
  return null;
}
