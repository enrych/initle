// A Worker without PROGRESS_SECRET fails closed (#19): Daily/Solo guesses answer 503 with a clear message.
// It has no POSTHOG_KEY either (POSTHOG_HOST points at the `posthog` stand-in): analytics sends nothing (#49).
import { assert, fetch, newToken, sleep, test } from "./fixtures";

test("without PROGRESS_SECRET, Daily and Solo guesses fail closed", async ({ baseURL }) => {
  const post = async (path: string, body: object) => {
    const res = await fetch(baseURL + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  const { day } = await (await fetch(`${baseURL}/api/daily`)).json();
  assert(day, "the Daily puzzle itself should still load");
  const daily = await post("/api/daily/guess", { day, guess: "qqq zzz" });
  assert(daily.status === 503 && /Daily is unavailable/.test(daily.body.error), "daily guess " + JSON.stringify(daily));
  const next = await post("/api/solo/next", { packs: ["idioms"], exclude: [] });
  assert(next.status === 200, "solo next " + JSON.stringify(next));
  for (const [path, body] of [
    ["/api/solo/guess", { id: next.body.id, guess: "qqq zzz" }],
    ["/api/solo/giveup", { id: next.body.id }],
  ] as const) {
    const r = await post(path, body);
    assert(r.status === 503 && /Solo is unavailable/.test(r.body.error), `${path} ${JSON.stringify(r)}`);
  }
});

test("without POSTHOG_KEY, analytics sends nothing", async ({ baseURL, posthog }) => {
  // Opening the app (GET /api/me makes the player, then each call would be an game_opened): nothing reaches PostHog.
  const token = newToken();
  for (let i = 0; i < 2; i++) {
    const me = await fetch(`${baseURL}/api/me`, { headers: { "x-initle-token": token } });
    assert(me.ok && (await me.json())?.id, `GET /api/me ${me.status}`);
  }
  await sleep(800);
  assert(posthog.events.length === 0, `analytics sent ${posthog.events.length} request(s) without POSTHOG_KEY`);
});
