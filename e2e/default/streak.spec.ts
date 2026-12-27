// The Daily streak belongs to the player on the server: any device holding that player shows the same streak, alive
// until the day after the last Daily played.
import type { Page } from "@playwright/test";
import { streakAtRiskText } from "@initle/core";
import { PHONE } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { SEEDED_PLAYERS, type SeededPlayer } from "../support/seeded-players";
import { TEST_NOW } from "../support/workers";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";

const streakBadge = (page: Page) => page.getByText(/^🔥 \d+$/);

/**
 * Home on a new device holding `player` (as after signing in there): nothing of the player is on it but the token.
 * The browser's date is the Workers' (TEST_NOW): Home reads the streak on the device's own date.
 */
async function openHomeAs(newContext: NewContext, baseURL: string, player: SeededPlayer) {
  const context = await newContext(PHONE);
  await context.clock.setFixedTime(TEST_NOW);
  await context.addInitScript(
    ({ key, token }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ token, name: "", avatar: "🦊" }));
    },
    { key: IDENTITY_KEY, token: player.token },
  );
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  return page;
}

test("a streak last played yesterday is alive and still to keep today, on every device of the player", async ({ baseURL, newContext }) => {
  const player = SEEDED_PLAYERS.playedYesterday;
  for (const device of ["first", "second"]) {
    const page = await openHomeAs(newContext, baseURL!, player);
    await expect(streakBadge(page), `${device} device`).toHaveText(`🔥 ${player.streak.days}`);
    await expect(page.getByText(`${streakAtRiskText(player.streak.days)}!`)).toBeVisible();
  }
});

test("a streak played today is done for the day", async ({ baseURL, newContext }) => {
  const player = SEEDED_PLAYERS.playedToday;
  const page = await openHomeAs(newContext, baseURL!, player);
  await expect(streakBadge(page)).toHaveText(`🔥 ${player.streak.days}`);
  await expect(page.getByText("Done today. See you tomorrow!")).toBeVisible();
});

test("a new visitor has no streak yet", async ({ baseURL, newContext }) => {
  const context = await newContext(PHONE);
  await context.clock.setFixedTime(TEST_NOW);
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.getByText("New initials every day. Start a streak!")).toBeVisible();
  await expect(streakBadge(page)).toHaveCount(0);
});
