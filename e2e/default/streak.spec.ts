// The Daily streak belongs to the player on the server, signed in or not: every visitor has a server player from their
// first visit, so a guest's solve counts, and any device holding that player shows the same streak.
import { TEST_NOW } from "../support/workers";
import type { Page } from "@playwright/test";
import { CONFIG } from "@initle/core";
import { learnTodaysAnswer, WRONG_GUESS } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { storedToken } from "../support/storage";

const streakBadge = (page: Page) => page.getByText(/^🔥 \d+$/);
const statValue = (page: Page, label: string) => page.getByText(label, { exact: true }).locator("xpath=preceding-sibling::div");

test("a guest's Daily solve counts on the server, and another device of the same player shows the same streak", async ({ baseURL, newContext }) => {
  const { answer } = await learnTodaysAnswer(baseURL!);

  // Device A: a guest (never signed in) solves today's Daily. The browsers' date is the Workers' (TEST_NOW): Home
  // reads the streak on the device's own date.
  const aContext = await newContext(PHONE);
  await aContext.clock.setFixedTime(TEST_NOW);
  const a = await aContext.newPage();
  await a.goto(`${baseURL}/`);
  await expect(a.getByRole("button", { name: "Sign in" })).toBeVisible();
  await a.goto(`${baseURL}/daily`);
  await a.getByPlaceholder("Your guess").fill(answer);
  await a.getByPlaceholder("Your guess").press("Enter");
  await expect(a.getByText("Solved in 1!")).toBeVisible();
  await expect(statValue(a, "Streak")).toHaveText("1");
  await a.goto(`${baseURL}/`);
  await expect(streakBadge(a)).toHaveText("🔥 1");

  // Device B: a new device holding the same player (as after signing in there). Nothing of A's is on it but the token.
  const token = await storedToken(a);
  const bContext = await newContext(PHONE);
  await bContext.clock.setFixedTime(TEST_NOW);
  await bContext.addInitScript(
    ({ key, token }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ token, name: "", avatar: "🦊" }));
    },
    { key: IDENTITY_KEY, token },
  );
  const b = await bContext.newPage();
  await b.goto(`${baseURL}/`);
  await expect(streakBadge(b)).toHaveText("🔥 1");
  await expect(b.getByText("Done today. See you tomorrow!")).toBeVisible();
  await b.goto(`${baseURL}/daily`);
  await expect(b.getByText("Solved in 1!")).toBeVisible();
  await expect(statValue(b, "Streak")).toHaveText("1");
  await expect(statValue(b, "Played")).toHaveText("1");
});

test("a failed Daily still continues the streak: it counts days played", async ({ baseURL, newContext }) => {
  const context = await newContext(PHONE);
  await context.clock.setFixedTime(TEST_NOW);
  const page = await context.newPage();
  await page.goto(`${baseURL}/daily`);
  for (let stage = 0; stage < CONFIG.STAGES; stage++) {
    await page.getByPlaceholder("Your guess").fill(`${WRONG_GUESS} ${stage}`);
    await page.getByPlaceholder("Your guess").press("Enter");
    await expect(page.getByText(`${WRONG_GUESS} ${stage}`)).toBeVisible();
  }
  await expect(page.getByText("So close.")).toBeVisible();
  await expect(statValue(page, "Streak")).toHaveText("1");
  await expect(statValue(page, "Win %")).toHaveText("0");
  await expect(page.getByText("Streak: days in a row you played, solved or not.")).toBeVisible();
  await page.goto(`${baseURL}/`);
  await expect(streakBadge(page)).toHaveText("🔥 1");
});
