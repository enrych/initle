// Product analytics: server-side events to PostHog (no browser SDK, no cookies). Off unless the POSTHOG_KEY
// secret is set. Sending never slows or fails a request: callers hand the promise to waitUntil.
//
// The event catalogue below is the single source of truth: every event's name and property types live in
// Events, and track() is the only way to send one.
//
// Conventions for every event:
// - Events are `object_verb`, past tense, snake_case (`game_opened`).
// - Our properties are snake_case; true/false properties start with `is_`; counts are plain plurals.
// - `$`-prefixed properties are PostHog's standard ones ($os, $browser, $device_type, $ip...): their names and
//   values follow PostHog, so its built-in breakdowns work.
// - Our own fixed-choice values are lowercase strings.
// - Use the game's own words.
// - Every occurrence is sent, and PostHog does the counting: no server-side de-duplication.
// - A new event needs an issue that says what decision it informs.
//
// Adding one: a line in Events (name and property types), then `track(env, who, "name", { ... })` where it happens.
//
// Every event also carries the common properties (track adds them):
// - distinct_id: the player's private account id (players.account_id, a UUIDv7). Never the friend code,
//   names, emails or IPs. No account (no token, or over the new-player limit): nothing is sent.
// - is_signed_in: the account has a saved sign-in (Google).
// - is_installed_app: the page runs as the installed app (display-mode standalone). The page says so in the
//   `x-initle-platform` header (`installed_app`); anything else is the browser.
// - $os, $browser, $device_type: coarse buckets read on the server from the User-Agent header (platform/user-agent.ts).
//   The User-Agent itself is never stored or sent.
// - the privacy settings: no IP and no GeoIP. A person profile holds only these properties (PostHog Persons and cohorts).
import { PLATFORM_HEADER, Platform, type ReminderCardEvent } from "@initle/core";
import type { Merge } from "../auth/sign-in";
import type { Player } from "../players/player";
import { logFailure } from "../platform/log";
import { type Browser, type DeviceType, type Os, readDevice } from "../platform/user-agent";

type PostHogEnv = Pick<Env, "POSTHOG_KEY" | "POSTHOG_HOST">;

/** The event catalogue: each event's name and its own properties (besides the common ones). */
type Events = {
  /**
   * The game was opened: sent from GET /api/me, which the app calls once per open, every time. Daily active players
   * are unique users of this event per day. Only the common properties.
   */
  game_opened: Record<string, never>;
  /** The Daily's reveal showed the card asking to turn reminders on: once per device. */
  reminder_card_shown: Record<string, never>;
  /** The player answered that card: turned reminders on, or Not now. */
  reminder_card_answered: { answer: Exclude<ReminderCardEvent, typeof ReminderCardEvent.SHOWN> };
};

/** The page's installed-app signal: anything but `installed_app` is the browser. */
const isInstalledApp = (value: unknown): boolean => value === Platform.INSTALLED_APP;

/** Who: the account and how they are playing. */
export type Who = { accountId: string; isSignedIn: boolean; isInstalledApp: boolean; os: Os; browser: Browser; deviceType: DeviceType };

/** Analytics' `who` for this request's player: their private account, sign-in, installed app or not, and device. */
export function whoOf(req: Request, player: Player): Who {
  const { os, browser, deviceType } = readDevice(req.headers.get("user-agent"));
  return { accountId: player.account_id, isSignedIn: player.signed_in === 1, isInstalledApp: isInstalledApp(req.headers.get(PLATFORM_HEADER)), os, browser, deviceType };
}

/** When POSTHOG_HOST is unset (it is set in wrangler.jsonc). */
const DEFAULT_HOST = "https://eu.i.posthog.com";
const CAPTURE_TIMEOUT_MS = 3000;
// The request comes from Cloudflare, so its IP (and the location PostHog would derive) is never the player's: drop both.
const PRIVACY = { $ip: null, $geoip_disable: true };

async function capture(env: PostHogEnv, event: string, properties: Record<string, unknown>) {
  const res = await fetch(`${env.POSTHOG_HOST || DEFAULT_HOST}/batch/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
    body: JSON.stringify({
      api_key: env.POSTHOG_KEY,
      batch: [{ event, timestamp: new Date().toISOString(), properties: { ...properties, ...PRIVACY } }],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** Send `event` for `who`, with the common properties. No key or no account: nothing is sent. Never throws. */
export async function track<E extends keyof Events>(env: PostHogEnv, who: Who | null | undefined, event: E, properties: Events[E]): Promise<void> {
  if (!env.POSTHOG_KEY || !who) return;
  try {
    await capture(env, event, {
      ...properties,
      distinct_id: who.accountId,
      is_signed_in: who.isSignedIn,
      is_installed_app: who.isInstalledApp,
      $os: who.os,
      $browser: who.browser,
      $device_type: who.deviceType,
    });
  } catch (e) {
    logFailure("posthog capture failed", e);
  }
}

/**
 * A guest signed in on a device whose sign-in already belonged to another account: the guest account is gone,
 * so its history joins the account's. PostHog merges two distinct ids only through a person, so
 * `$create_alias` makes `into` a person and attaches `from` to it.
 * Never throws.
 */
export async function alias(env: PostHogEnv, merge: Merge): Promise<void> {
  if (!env.POSTHOG_KEY || !merge.from || !merge.into) return;
  try {
    await capture(env, "$create_alias", { distinct_id: merge.into, alias: merge.from });
  } catch (e) {
    logFailure("posthog alias failed", e);
  }
}
