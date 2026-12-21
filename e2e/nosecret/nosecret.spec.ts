// A Worker without PROGRESS_SECRET fails closed: Daily and Solo guesses answer 503 with a clear message. It has no
// POSTHOG_KEY either (POSTHOG_HOST points at the `posthog` stand-in): analytics sends nothing.
import { apiClient, newToken, okBody, WRONG_GUESS } from "../support/api";
import { expect, test } from "../support/fixtures";

test("without PROGRESS_SECRET, Daily and Solo guesses fail closed", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const { day } = okBody(await api.get("/api/daily"), "the Daily puzzle itself");
  const daily = await api.post("/api/daily/guess", { day, guess: WRONG_GUESS });
  expect(daily.status).toBe(503);
  expect(daily.body.error).toMatch(/Daily is unavailable/);

  const { id } = okBody(await api.post("/api/solo/next", { packs: ["idioms"], exclude: [] }), "solo next");
  for (const [path, body] of [
    ["/api/solo/guess", { id, guess: WRONG_GUESS }],
    ["/api/solo/giveup", { id }],
  ] as const) {
    const res = await api.post(path, body);
    expect(res.status, path).toBe(503);
    expect(res.body.error, path).toMatch(/Solo is unavailable/);
  }
});

test("without POSTHOG_KEY, opening the app sends no analytics", async ({ baseURL, posthog }) => {
  const device = apiClient(baseURL!, { token: newToken() });
  // The first open makes the player; each open would be a game_opened.
  for (let open = 0; open < 2; open++) expect(okBody(await device.get("/api/me"), "GET /api/me").id).toEqual(expect.any(String));
  await posthog.waitForStrayEvents();
  expect(posthog.events).toEqual([]);
});
