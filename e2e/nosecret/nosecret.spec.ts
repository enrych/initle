// A Worker without PROGRESS_SECRET fails closed: a sign-in or a Solo game can't start, with a clear message. It has no
// POSTHOG_KEY either (POSTHOG_HOST points at the `posthog` stand-in): analytics sends nothing.
import { ROUND_LENGTHS_MS } from "@initle/core";
import { apiClient, newToken, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";

test("without PROGRESS_SECRET, Google sign-in fails closed", async ({ baseURL }) => {
  const device = apiClient(baseURL!, { token: newToken() });
  expect(okBody(await device.get("/api/account"), "the sign-ins on offer").available).toEqual(["google"]);
  const start = await device.post("/api/auth/google/start");
  expect(start.status).toBe(503);
  expect(start.body.error).toMatch(/Sign-in is unavailable/);
});

test("without PROGRESS_SECRET, Solo fails closed", async ({ baseURL }) => {
  const start = await apiClient(baseURL!, { token: newToken() }).post("/api/solo/games", { durationMs: ROUND_LENGTHS_MS[0] });
  expect(start.status).toBe(503);
  expect(start.body.error).toMatch(/Solo is unavailable/);
});

test("without POSTHOG_KEY, opening the app sends no analytics", async ({ baseURL, posthog }) => {
  const device = apiClient(baseURL!, { token: newToken() });
  // The first open makes the player; each open would be a game_opened.
  for (let open = 0; open < 2; open++) expect(okBody(await device.get("/api/me"), "GET /api/me").id).toEqual(expect.any(String));
  await posthog.waitForStrayEvents();
  expect(posthog.events).toEqual([]);
});
