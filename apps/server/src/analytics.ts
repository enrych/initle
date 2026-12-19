// Product analytics: a few server-side events to PostHog (no browser SDK, no cookies).
// The person is always the player's private account id (players.account_id, a UUIDv7), never the friend code,
// names, emails or IPs. Every token gets a player on its first request (social.ts ensurePlayer), so every
// token-bearing request counts. Off unless the POSTHOG_KEY secret is set. Sending never slows or fails a
// request: callers hand the promise to waitUntil.
import { dayNumber } from "@initle/core";
import type { Merge } from "./auth";
import { accountIdFor } from "./social";

type PostHogEnv = Pick<Env, "DB" | "POSTHOG_KEY" | "POSTHOG_HOST">;

const DEFAULT_HOST = "https://eu.i.posthog.com";
const MAX_ENTRIES = 10_000;
/** Once-only events already sent from this isolate (`player_active:${id}:${day}`, ...). */
const sent = new Map<string, true>();

/** Insert into a bounded Map, evicting the oldest entry. */
function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value!);
}

// The request comes from Cloudflare, so its IP (and the location PostHog would derive) is never the player's: drop both.
const NO_IP = { $ip: null, $geoip_disable: true };

async function capture(env: PostHogEnv, batch: { event: string; properties: Record<string, unknown> }[]) {
  const timestamp = new Date().toISOString();
  const res = await fetch(`${env.POSTHOG_HOST || DEFAULT_HOST}/batch/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(3000),
    body: JSON.stringify({ api_key: env.POSTHOG_KEY, batch: batch.map((e) => ({ event: e.event, timestamp, properties: { ...e.properties, ...NO_IP } })) }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** `once`: send this event at most once per player per day from this isolate. */
type Event = { event: string; properties?: Record<string, unknown>; once?: boolean };

/**
 * Send `events` for the account behind `token`, plus `player_active` the first time this isolate sees them today
 * (the DAU source). Pass `accountId` when the caller already looked the token up.
 * No key or no token: nothing is sent. Never throws.
 */
export async function track(env: PostHogEnv, token: string | null, events: Event[] = [], accountId?: string): Promise<void> {
  if (!env.POSTHOG_KEY || !token) return;
  const claimed: string[] = [];
  try {
    const id = accountId ?? (await accountIdFor(env.DB, token));
    const day = dayNumber(Date.now());
    const batch = [{ event: "player_active", once: true }, ...events].filter((e) => {
      if (!e.once) return true;
      const key = `${e.event}:${id}:${day}`;
      if (sent.has(key)) return false;
      remember(sent, key, true);
      claimed.push(key);
      return true;
    });
    if (batch.length === 0) return;
    // Personless events ($process_person_profile: false): the cheap kind. Unique users still count by distinct_id.
    await capture(
      env,
      batch.map((e) => ({ event: e.event, properties: { ...("properties" in e ? e.properties : {}), distinct_id: id, game: "initle", $process_person_profile: false } })),
    );
  } catch (e) {
    // Let the next request retry the once-only events.
    for (const key of claimed) sent.delete(key);
    console.error("posthog capture failed", e);
  }
}

/**
 * A guest signed in on a device whose sign-in already belonged to another account: the guest account is gone,
 * so its history joins the account's. PostHog merges two distinct ids only through a person, so this is the
 * one event sent with a person profile: `$create_alias` makes `into` a person and attaches `from` to it.
 * Never throws.
 */
export async function alias(env: PostHogEnv, merge: Merge): Promise<void> {
  if (!env.POSTHOG_KEY) return;
  try {
    await capture(env, [{ event: "$create_alias", properties: { distinct_id: merge.into, alias: merge.from, game: "initle" } }]);
  } catch (e) {
    console.error("posthog alias failed", e);
  }
}
