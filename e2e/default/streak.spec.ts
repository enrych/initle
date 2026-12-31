// The Daily streak belongs to the player on the server: any device holding that player shows the same streak, alive
// until the day after the last Daily played. A streak kept by playing today is in daily.spec.
import type { Page } from "@playwright/test";
import { streakAtRiskText } from "@initle/core";
import { SIGNED_TOKEN_RE } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { newDeviceOf } from "../support/player-device";
import { SEEDED_PLAYERS, type SeededPlayer } from "../support/seeded-players";
import { storedToken } from "../support/storage";
import { TEST_NOW } from "../support/workers";

const streakBadge = (page: Page) => page.getByText(/^🔥 \d+$/);

/** Home on a new device holding `player`: Home shows the streak on the server's date for the player (TEST_NOW). */
async function openHomeAs(newContext: NewContext, baseURL: string, player: SeededPlayer) {
  const page = await (await newDeviceOf(newContext, player.token)).newPage();
  await page.goto(`${baseURL}/`);
  return page;
}

test("a streak last played yesterday is alive and still to keep today, on every device of the player", async ({ baseURL, newContext }) => {
  const player = SEEDED_PLAYERS.playedYesterday;
  for (const device of ["first", "second"]) {
    const page = await openHomeAs(newContext, baseURL!, player);
    await expect(streakBadge(page), `${device} device`).toHaveText(`🔥 ${player.streak.days}`);
    await expect(page.getByText(`${streakAtRiskText(player.streak.days)}!`)).toBeVisible();
    // Seeded as a device from before signed tokens: it is handed the player's signed token, and keeps it.
    await expect.poll(() => storedToken(page), { message: `${device} device's token` }).toMatch(SIGNED_TOKEN_RE);
  }
});

test("a new visitor has no streak yet", async ({ baseURL, newContext }) => {
  const context = await newContext(PHONE);
  await context.clock.setFixedTime(TEST_NOW);
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.getByText("New initials every day. Start a streak!")).toBeVisible();
  await expect(streakBadge(page)).toHaveCount(0);
});
