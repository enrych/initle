// A Worker without PROGRESS_SECRET fails closed: a sign-in, a Solo game, the Daily or a room game can't start, with a
// clear message, and every screen offers to try again rather than crashing. It has no POSTHOG_KEY either (POSTHOG_HOST
// points at the `posthog` stand-in): analytics sends nothing.
import { PICKABLE_LETTERS, ROUND_LENGTHS_MS } from "@initle/core";
import { apiClient, newToken, okBody } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { joinRoom } from "../support/room-bot";
import { openPlayWithFriends } from "../support/home";

test("without PROGRESS_SECRET, Google sign-in fails closed", async ({ baseURL }) => {
  const device = apiClient(baseURL!, { token: newToken() });
  expect(okBody(await device.get("/api/account"), "the sign-ins on offer").available).toEqual(["google"]);
  const start = await device.post("/api/auth/google/start");
  expect(start.status).toBe(503);
  expect(start.body.error).toMatch(/Sign-in is unavailable/);
});

test("without PROGRESS_SECRET, Solo fails closed", async ({ baseURL }) => {
  const start = await apiClient(baseURL!, { token: newToken() }).post("/api/solo/games", { durationMs: ROUND_LENGTHS_MS[0], letters: PICKABLE_LETTERS });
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

test("without PROGRESS_SECRET, the Daily says it is unavailable and offers Try again", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/daily`);
  await expect(page.getByText("The Daily is unavailable right now. Try again soon.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The Daily is unavailable right now. Try again soon.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Something broke" })).toHaveCount(0);
});

test("without PROGRESS_SECRET, Solo's Start says it is unavailable and stays ready to try again", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  const start = page.getByRole("button", { name: "Start" });
  await start.click();
  await expect(page.getByTestId("toast")).toHaveText("Solo is unavailable right now. Try again soon.");
  await expect(start).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Something broke" })).toHaveCount(0);
});

test("without PROGRESS_SECRET, a room's Start says rooms are unavailable and the lobby stays", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  await openPlayWithFriends(page, baseURL!);
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  await expect(page.getByText("👑 Host"), "the first in hosts").toBeVisible();
  const ben = await joinRoom(baseURL!, page.url().split("/r/")[1]!, { name: "Ben", token: newToken() });
  const start = page.getByRole("button", { name: "Start" });
  await start.click();
  await expect(page.getByTestId("toast")).toHaveText("Rooms are unavailable right now. Try again soon.");
  await expect(start).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Something broke" })).toHaveCount(0);
  ben.close();
});
