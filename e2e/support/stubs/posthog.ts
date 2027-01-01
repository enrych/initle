// PostHog's capture endpoint (POSTHOG_HOST): records every event it is sent. A malformed capture is recorded as a
// BAD_REQUEST event, so a test can fail on it.
import { createServer } from "node:http";
import { listen, readBody, stop } from "./http";

export const POSTHOG_KEY = "test";
export const BAD_REQUEST_EVENT = "BAD_REQUEST";
export const GAME_OPENED = "game_opened";
export const REMINDER_CARD_SHOWN = "reminder_card_shown";
export const REMINDER_CARD_ANSWERED = "reminder_card_answered";
/** Every property a game_opened carries: never more. */
export const COMMON_PROPERTIES = ["$browser", "$device_type", "$geoip_disable", "$ip", "$os", "distinct_id", "is_installed_app", "is_signed_in"];

export type CapturedEvent = { event: string; timestamp?: string; properties: Record<string, unknown> & { distinct_id?: string } };
export type PostHogStub = {
  events: CapturedEvent[];
  /** Gives events of requests already answered time to arrive, before checking that none did. */
  waitForStrayEvents: () => Promise<void>;
};

/** The Worker sends events in the background (waitUntil), after answering: an event that should not exist can only be
 * ruled out by waiting this long for it. */
const STRAY_EVENT_WINDOW_MS = 800;

export async function startPostHog(port: number | undefined): Promise<{ stub: PostHogStub; stop: () => Promise<void> }> {
  const events: CapturedEvent[] = [];
  const server = createServer(async (req, res) => {
    const text = (await readBody(req)).toString();
    const batch = readBatch(req.method, req.url, text);
    if (!batch) {
      console.error(`bad capture ${req.method} ${req.url} ${text}`);
      events.push({ event: BAD_REQUEST_EVENT, properties: {} });
      res.writeHead(400).end();
      return;
    }
    events.push(...batch);
    res.writeHead(200, { "content-type": "application/json" }).end('{"status":"Ok"}');
  });
  await listen(server, port, "PostHog");
  const waitForStrayEvents = () => new Promise<void>((done) => setTimeout(done, STRAY_EVENT_WINDOW_MS));
  return { stub: { events, waitForStrayEvents }, stop: () => stop(server) };
}

/** The events of a well-formed batch capture, or null. */
function readBatch(method: string | undefined, path: string | undefined, text: string): CapturedEvent[] | null {
  if (method !== "POST" || path !== "/batch/") return null;
  try {
    const json = JSON.parse(text);
    return json.api_key === POSTHOG_KEY && Array.isArray(json.batch) ? json.batch : null;
  } catch {
    return null;
  }
}
