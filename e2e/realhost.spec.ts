// Analytics only goes to the real PostHog from the production site (#53). The realhost Worker has a key and the real
// PostHog host (POSTHOG_KEY=test, POSTHOG_HOST=https://eu.i.posthog.com), but is served on localhost: it must send
// nothing. Opening the app (GET /api/me, the game_opened event) has to hold back, even with a forged host header,
// which the Worker logs ("posthog held back", one line per event), read from its log. A send that got through can't
// be seen here (PostHog accepts any key), so the check is that each one was held back, from localhost.
// That events do get through from localhost to a stand-in host is proven by posthog.spec.ts, so a host check that
// blocks everything fails there.
import { readFileSync } from "node:fs";
import { WORKERS_DIR } from "../playwright.config";
import { assert, fetch, newToken, sleep, test } from "./fixtures";

test("a Worker off the production host sends nothing to the real PostHog", async ({ baseURL }) => {
  const token = newToken();
  // The second open forges the host: it must not change anything (the host comes from the request URL only).
  for (const headers of [{}, { host: "initle.enry.ch", "x-forwarded-host": "initle.enry.ch" }] as Record<string, string>[]) {
    const res = await fetch(`${baseURL}/api/me`, { headers: { "x-initle-token": token, ...headers } });
    assert(res.ok && (await res.json())?.id, `GET /api/me ${res.status}`);
  }

  // Events go out in the background (waitUntil): give them time, then read the Worker's log.
  const log = () => readFileSync(`${WORKERS_DIR}/realhost/worker.log`, "utf8");
  const held = () => log().split("\n").filter((l) => l.includes("posthog held back"));
  for (let i = 0; i < 60 && held().length < 2; i++) await sleep(50);
  await sleep(500);
  const lines = held();
  assert(lines.length === 2 && lines.every((l) => l.includes("game_opened from localhost,")), "expected both opens held back, from localhost: " + JSON.stringify(lines));
  assert(!log().includes("posthog capture failed"), "the Worker tried to send to the real PostHog");
});
