// Product analytics: server-side events to PostHog (no browser SDK, no cookies). Off unless the POSTHOG_KEY
// secret is set. Sending never slows or fails a request: callers hand the promise to waitUntil.
//
// The event catalogue below is the single source of truth: every event's name and property types live in
// Events, and track() is the only way to send one.
//
// Conventions for every event:
// - Events are `object_verb`, past tense, snake_case (`game_opened`).
// - Our properties are snake_case; true/false properties start with `is_`; counts are plain plurals (`hints`).
// - `$`-prefixed properties are PostHog's standard ones ($os, $browser, $device_type, $ip...): their names and
//   values follow PostHog, so its built-in breakdowns work.
// - Our own fixed-choice values are lowercase strings.
// - Use the game's own words: deck, hint, clue, attempt.
// - Every occurrence is sent, and PostHog does the counting: no server-side de-duplication.
// - A new event needs an issue that says what decision it informs.
//
// Adding one: a line in Events (name and property types), then `track(env, host, who, "name", { ... })` where it happens.
//
// Only the production site sends to the real PostHog (see mayCapture): a Worker on any other host (localhost,
// *.workers.dev, staging) sends nothing there, even with the real key. A stand-in POSTHOG_HOST (tests) works anywhere.
//
// Every event also carries the common properties (track adds them):
// - distinct_id: the player's private account id (players.account_id, a UUIDv7). Never the friend code,
//   names, emails or IPs. No account (no token, or over the new-player limit): nothing is sent.
// - is_signed_in: the account has a saved sign-in (Google).
// - is_installed_app: the page runs as the installed app (display-mode standalone). The page says so in the
//   `x-initle-platform` header (`installed_app`); anything else is the browser.
// - $os, $browser, $device_type: coarse buckets read on the server from the User-Agent header (src/useragent.ts).
//   The User-Agent itself is never stored or sent.
// - the privacy settings: no IP, no GeoIP, no person profile.
import type { Merge } from "./auth";
import type { Browser, DeviceType, Os } from "./useragent";

type PostHogEnv = Pick<Env, "POSTHOG_KEY" | "POSTHOG_HOST"> & Partial<Pick<Env, "PRODUCTION_HOST">>;

/** The event catalogue: each event's name and its own properties (besides the common ones). */
type Events = {
  /**
   * The game was opened: sent from GET /api/me, which the app calls once per open, every time. Daily active players
   * are unique users of this event per day. Only the common properties.
   */
  game_opened: Record<string, never>;
};

/** The page's installed-app signal: `installed_app` when it runs standalone. Anything else is the browser. */
export const PLATFORM_HEADER = "x-initle-platform";
export const isInstalledApp = (value: unknown): boolean => value === "installed_app";

/** Who: the account and how they are playing. */
export type Who = { accountId: string; isSignedIn: boolean; isInstalledApp: boolean; os: Os; browser: Browser; deviceType: DeviceType };

const DEFAULT_HOST = "https://eu.i.posthog.com";

/**
 * May a Worker serving `host` (the hostname of the request URL as the Worker saw it; never a header or client value)
 * send to the PostHog host in `env`? Real PostHog hosts (*.posthog.com) only from the PRODUCTION_HOST var (unset or
 * empty: never); any other host is a test stand-in, allowed anywhere.
 */
export function mayCapture(host: string, env: { POSTHOG_HOST?: string; PRODUCTION_HOST?: string }): boolean {
  if (env.PRODUCTION_HOST && host === env.PRODUCTION_HOST) return true;
  try {
    const target = new URL(env.POSTHOG_HOST || DEFAULT_HOST).hostname;
    return target !== "posthog.com" && !target.endsWith(".posthog.com");
  } catch {
    return false;
  }
}
// The request comes from Cloudflare, so its IP (and the location PostHog would derive) is never the player's: drop both.
const PRIVACY = { $ip: null, $geoip_disable: true };

async function capture(env: PostHogEnv, host: string, event: string, properties: Record<string, unknown>) {
  if (!mayCapture(host, env)) {
    // One line per held-back event: a real key on a local or staging Worker shows up here instead of in PostHog.
    console.log(`posthog held back: ${event} from ${host || "an unknown host"}, not the production host`);
    return;
  }
  const res = await fetch(`${env.POSTHOG_HOST || DEFAULT_HOST}/batch/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(3000),
    body: JSON.stringify({
      api_key: env.POSTHOG_KEY,
      batch: [{ event, timestamp: new Date().toISOString(), properties: { ...properties, ...PRIVACY } }],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** Send `event` for `who` from the site at `host` (see mayCapture), with the common properties. No key or no account: nothing is sent. Never throws. */
export async function track<E extends keyof Events>(env: PostHogEnv, host: string, who: Who | null | undefined, event: E, properties: Events[E]): Promise<void> {
  if (!env.POSTHOG_KEY || !who) return;
  try {
    // Personless events ($process_person_profile: false): the cheap kind. Unique users still count by distinct_id.
    await capture(env, host, event, {
      ...properties,
      distinct_id: who.accountId,
      is_signed_in: who.isSignedIn,
      is_installed_app: who.isInstalledApp,
      $os: who.os,
      $browser: who.browser,
      $device_type: who.deviceType,
      $process_person_profile: false,
    });
  } catch (e) {
    console.error("posthog capture failed", e);
  }
}

/**
 * A guest signed in on a device whose sign-in already belonged to another account: the guest account is gone,
 * so its history joins the account's. PostHog merges two distinct ids only through a person, so this is the
 * one event sent with a person profile: `$create_alias` makes `into` a person and attaches `from` to it.
 * Never throws.
 */
export async function alias(env: PostHogEnv, host: string, merge: Merge): Promise<void> {
  if (!env.POSTHOG_KEY || !merge.from || !merge.into) return;
  try {
    await capture(env, host, "$create_alias", { distinct_id: merge.into, alias: merge.from });
  } catch (e) {
    console.error("posthog alias failed", e);
  }
}
