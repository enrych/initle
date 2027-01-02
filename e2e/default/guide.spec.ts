// The guide before a device's first game (#327): three slides (the game playing itself on G O T, what counts, the
// Daily and the other games) over the Daily's and Solo's start screens and a room's lobby, once per device, closable
// at any slide, never touching the Daily unless its own Start is pressed; watched again from How to play.
import type { Page } from "@playwright/test";
import { GAME_EXAMPLE, GAME_RULE_IN_FULL, NAME_KINDS } from "../../apps/web/src/shared/game/example";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { openPlayWithFriends } from "../support/home";

/** The Daily's length in the test Workers' settings. */
const DAILY_SECONDS = 90;
const LAPTOP = { viewport: { width: 1440, height: 900 } };

const guide = (page: Page) => page.getByRole("dialog");

/** Goes through the three slides with the keyboard, a screenshot of each as `<name>-<slide>`. */
async function readSlides(page: Page, shot: (page: Page, name: string, settleMs?: number) => Promise<void>, name: string) {
  await expect(guide(page)).toHaveAccessibleName("How to play");
  // The game playing itself: each name listed with its kind as it counts, the entry that doesn't count last with why.
  const demoLine = (text: string) => guide(page).locator("li", { hasText: text });
  const [firstName] = GAME_EXAMPLE.names;
  const { notCounted } = GAME_EXAMPLE;
  await expect(demoLine(firstName.text)).toHaveText(`${firstName.text}${NAME_KINDS[firstName.kind].emoji}✓`);
  await shot(page, `${name}-1-how-to-play-playing`, 600);
  await expect(demoLine(notCounted.text)).toHaveText(`${notCounted.text}✗${notCounted.why}`);
  await expect(guide(page).getByRole("figure")).toHaveAccessibleName(new RegExp(`${notCounted.text}: not counted, ${notCounted.why}`));
  await expect(guide(page)).toContainText(GAME_RULE_IN_FULL);
  await shot(page, `${name}-1-how-to-play`, 300);
  await guide(page).getByRole("button", { name: "Next" }).focus();
  await page.keyboard.press("Enter");
  await expect(guide(page)).toHaveAccessibleName("What counts");
  // What counts leads with the kinds of names, each a chip a screen reader reads by its label.
  const kinds = guide(page).getByRole("list", { name: "Names that count" }).getByRole("listitem");
  await expect(kinds).toHaveText(Object.values(NAME_KINDS).map(({ label }) => new RegExp(label)));
  await shot(page, `${name}-2-what-counts`, 300);
  await page.keyboard.press("Enter");
  await expect(guide(page)).toHaveAccessibleName("Every day");
  await expect(guide(page)).toContainText(`one go of ${DAILY_SECONDS} seconds`);
  await shot(page, `${name}-3-every-day`, 300);
}

test("the Daily: the guide before the first game, closable, shown once, the Daily not started", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext({ ...PHONE, hasSeenGuide: false })).newPage();
  await page.goto(`${baseURL}/daily`);
  await readSlides(page, shot, "phone");
  await page.keyboard.press("Escape");
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Today's initials, hidden until you start" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Today's initials, hidden until you start" })).toBeVisible();
});

test("Solo: the guide's Start starts the game the player opened", async ({ baseURL, newContext }) => {
  const page = await (await newContext({ ...PHONE, hasSeenGuide: false })).newPage();
  await page.goto(`${baseURL}/solo`);
  await guide(page).getByRole("button", { name: "Next" }).click();
  await guide(page).getByRole("button", { name: "Next" }).click();
  await guide(page).getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("textbox", { name: /^A name that fits / })).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
});

test("a room's lobby: the guide on a device's first visit, closed with ✕", async ({ baseURL, newContext }) => {
  const page = await (await newContext({ ...PHONE, hasSeenGuide: false })).newPage();
  await openPlayWithFriends(page, baseURL!);
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  await expect(guide(page)).toHaveAccessibleName("How to play");
  await guide(page).getByRole("button", { name: "Close" }).click();
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Players/ })).toBeVisible();
});

test("How to play: the guide watched again, back to the rules after it", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(LAPTOP)).newPage();
  await page.goto(baseURL!);
  await page.getByRole("button", { name: "How to play" }).click();
  await guide(page).getByRole("button", { name: "Watch how it's played" }).click();
  // The rules' sheet leaves as the guide comes in.
  await expect(guide(page)).toHaveCount(1);
  await readSlides(page, shot, "laptop");
  await guide(page).getByRole("button", { name: "Got it" }).click();
  await expect(guide(page)).toHaveCount(1);
  await expect(guide(page)).toContainText("Name as many proper names as you can that fit them");
});
