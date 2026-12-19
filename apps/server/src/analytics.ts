// Product analytics: a few server-side events to PostHog (no browser SDK, no cookies).
// The person is always the player's account id (friend code, players.id). Never names or emails.
// Tokens with no player row send nothing (for now: every visitor getting an account is a separate issue).
// Off unless the POSTHOG_KEY secret is set. Sending never slows or fails a request: callers hand the promise to waitUntil.
import { dayNumber } from "@initle/core";
import { findPlayer } from "./social";

const DEFAULT_HOST = "https://eu.i.posthog.com";
/** Players already counted active today, in this isolate (`${playerId}:${day}`). Oldest evicted first. */
const activeToday = new Map<string, true>();
const ACTIVE_MAX = 10_000;

type Event = { event: string; properties?: Record<string, unknown> };

/**
 * Send `events` for the player behind `token`, plus `player_active` the first time this isolate sees them today
 * (the DAU source). Pass `playerId` when the caller already looked the token up (null: no player).
 * No key, no token or no player: nothing is sent. Never throws.
 */
export async function track(env: Env, token: string | null, events: Event[] = [], playerId?: string | null): Promise<void> {
  if (!env.POSTHOG_KEY || !token) return;
  try {
    const id = playerId === undefined ? (await findPlayer(env.DB, token))?.id : playerId;
    if (!id) return;
    const key = `${id}:${dayNumber(Date.now())}`;
    const batch = [...events];
    if (!activeToday.has(key)) {
      activeToday.set(key, true);
      if (activeToday.size > ACTIVE_MAX) activeToday.delete(activeToday.keys().next().value!);
      batch.unshift({ event: "player_active" });
    }
    if (batch.length === 0) return;
    const timestamp = new Date().toISOString();
    const res = await fetch(`${env.POSTHOG_HOST || DEFAULT_HOST}/batch/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: env.POSTHOG_KEY,
        batch: batch.map((e) => ({
          event: e.event,
          timestamp,
          properties: { ...e.properties, distinct_id: id, game: "initle", $process_person_profile: false },
        })),
      }),
    });
    if (!res.ok) console.error("posthog capture failed", res.status);
  } catch (e) {
    console.error("posthog capture failed", e);
  }
}
