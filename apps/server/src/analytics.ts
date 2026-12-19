// Product analytics: a few server-side events to PostHog (no browser SDK, no cookies).
// The person is always the player's account id (friend code, players.id). Never names, emails or IPs.
// Tokens with no player row send nothing (for now: every visitor getting an account is a separate issue).
// Off unless the POSTHOG_KEY secret is set. Sending never slows or fails a request: callers hand the promise to waitUntil.
import { dayNumber } from "@initle/core";
import { findPlayer } from "./social";

const DEFAULT_HOST = "https://eu.i.posthog.com";
const MAX_ENTRIES = 10_000;
/** Once-only events already sent from this isolate (`player_active:${id}:${day}`, ...). */
const sent = new Map<string, true>();
/** Device token → player id, so most requests skip D1. A miss (no player yet) is re-checked after a while. */
const players = new Map<string, { id: string | null; at: number }>();
const MISS_TTL_MS = 10 * 60 * 1000;

/** Insert into a bounded Map, evicting the oldest entry. */
function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value!);
}

async function playerIdFor(env: Env, token: string): Promise<string | null> {
  const hit = players.get(token);
  if (hit && (hit.id || Date.now() - hit.at < MISS_TTL_MS)) return hit.id;
  const id = (await findPlayer(env.DB, token))?.id ?? null;
  remember(players, token, { id, at: Date.now() });
  return id;
}

/** `once`: send this event at most once per player per day from this isolate. */
type Event = { event: string; properties?: Record<string, unknown>; once?: boolean };

/**
 * Send `events` for the player behind `token`, plus `player_active` the first time this isolate sees them today
 * (the DAU source). Pass `playerId` when the caller already looked the token up (null: no player).
 * No key, no token or no player: nothing is sent. Never throws.
 */
export async function track(env: Env, token: string | null, events: Event[] = [], playerId?: string | null): Promise<void> {
  if (!env.POSTHOG_KEY || !token) return;
  const claimed: string[] = [];
  try {
    const id = playerId === undefined ? await playerIdFor(env, token) : playerId;
    if (!id) return;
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
    const timestamp = new Date().toISOString();
    const res = await fetch(`${env.POSTHOG_HOST || DEFAULT_HOST}/batch/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({
        api_key: env.POSTHOG_KEY,
        batch: batch.map((e) => ({
          event: e.event,
          timestamp,
          // The request comes from Cloudflare, so its IP (and the location PostHog would derive) is never the player's: drop both.
          properties: { ...("properties" in e ? e.properties : {}), distinct_id: id, game: "initle", $process_person_profile: false, $ip: null, $geoip_disable: true },
        })),
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    // Let the next request retry the once-only events.
    for (const key of claimed) sent.delete(key);
    console.error("posthog capture failed", e);
  }
}
