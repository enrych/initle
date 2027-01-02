// Home at a glance (#300, #307, #367): the rule, an example of what counts and the kinds of names that do, the top bar (logo; the leaderboards and the
// player's avatar, which opens their name and signing in), the Daily with the time to new initials, then Solo and rooms.
import { GAME_EXAMPLE, GAME_RULE, NAME_KINDS, WORKED_EXAMPLES } from "../../apps/web/src/shared/game/example";
import { spacedInitials } from "../../apps/web/src/shared/game/initials";
import { initialsOf } from "../../apps/web/src/shared/ui/initials";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { avatarButton } from "../support/home";
import { isPlayable } from "../support/seeded-names";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { type StoredIdentity, readStored, storedMe } from "../support/storage";

const RESET_LINE = /^New initials at midnight · in (\d+ h )?\d+ m$|under a minute$/;
/** Any initials board: its label spells the initials out. */
const INITIALS_BOARD = /^[A-Z]( [A-Z])*$/;

test("a first visit: the rule, the example, the kinds of names, the Daily's countdown, and no other initials", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(GAME_RULE);
  const example = page.getByRole("figure", { name: "Example" });
  await expect(example.getByRole("listitem")).toContainText(GAME_EXAMPLE.names.map(({ text }) => text));
  const kinds = page.getByRole("list", { name: "Names that count" }).getByRole("listitem");
  await expect(kinds).toHaveText(Object.values(NAME_KINDS).map(({ label }) => new RegExp(label)));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no sideways scroll").toBe(0);
  await expect(page.getByRole("img", { name: INITIALS_BOARD }), "the example's are the only initials on Home").toHaveAccessibleName(spacedInitials(GAME_EXAMPLE.initials));
  await expect(page.getByTestId("daily-reset")).toHaveText(RESET_LINE);
  await expect(page.getByText(/rarer finds/i)).toHaveCount(0);
  await expect(page.getByText("Rooms", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Your name"), "the name is picked from the avatar").toHaveCount(0);
  await shot(page, "home-first-visit", 800);
});

test("the example's initials are never dealt: they aren't playable", async () => {
  expect(await isPlayable(GAME_EXAMPLE.initials)).toBe(false);
});

test("How to play's worked examples are never dealt: their initials aren't playable", async () => {
  for (const { initials } of WORKED_EXAMPLES) expect(await isPlayable(initials), initials).toBe(false);
});

test("the top bar: the avatar shows the player's initials and opens their name; the trophy opens the leaderboards", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/`);
  const avatar = avatarButton(page);
  // The guest's player, saved under the name this device plays as.
  const isSavedUnderItsName = async () => {
    const me = await storedMe(page);
    const identity = await readStored<StoredIdentity>(page, IDENTITY_KEY);
    return me !== null && me.name === identity?.name;
  };
  await expect.poll(isSavedUnderItsName).toBe(true);
  const me = (await storedMe(page))!;
  await expect(avatar).toHaveText(initialsOf(me.name));

  await avatar.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Save your progress" });
  await expect(sheet.getByLabel("Your name")).toHaveValue(me.name);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(avatar, "closing hands the focus back").toBeFocused();

  await page.getByRole("link", { name: "Friends & leaderboards" }).click();
  await page.waitForURL((url) => url.pathname === "/friends");
});
