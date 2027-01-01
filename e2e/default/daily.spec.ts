// The Daily (#192, #309, #329): today's initials from the dev seed, one go against the clock (a correction accepted with Enter, a
// name, a non-name), then the reveal with a report, the names another player found (#321), the spoiler-free share and
// its link's preview image (#349), the streak the game kept, and the one-time ask to turn on reminders; another device of
// the player shows the same result and streak, and how their friends did today (#350). The test Workers' game timers run TIME_SCALE times faster, so the 90 s
// game lasts 18. What the server enforces (one attempt, the window, each name once, the streak once) is tested on the
// server (apps/server/test/daily.test.ts).
import { dailyResultImagePath, dayNumber, sharedDailyResultPath } from "@initle/core";
import type { Page } from "@playwright/test";
import { apiClient, createPlayer, okBody } from "../support/api";
import { IPHONE_SAFARI_UA, PHONE, TV } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { NOT_A_NAME, pickNames, readPlayableAliases } from "../support/seeded-names";
import { newDeviceOf } from "../support/player-device";
import { storedToken } from "../support/storage";
import { TEST_NOW } from "../support/workers";

/** Longer than the sped-up game, with room for a busy machine. */
const GAME_OVER_TIMEOUT_MS = 40_000;
/** The Daily of the Workers' date: the browsers are on UTC, as the Workers' calendar is. */
const DAY = dayNumber(Date.parse(TEST_NOW));

const yourNames = (page: Page) => page.getByRole("region", { name: "Your names" }).getByRole("listitem");
const shareText = (page: Page) => page.getByTestId("daily-share-text");
const streakTile = (page: Page) => page.getByText("Streak", { exact: true }).locator("..");
/** A link preview's size. */
const PREVIEW = { ...TV, viewport: { width: 1200, height: 630 } };
const previewImageOf = (html: string) => html.match(/property="og:image" content="([^"]*)"/)?.[1];

test("the Daily: one go on today's initials, the reveal, the share text, and the same result and streak on another device", async ({ baseURL, newContext, shot }) => {
  const aliases = await readPlayableAliases();
  // Reminders allowed by the browser but not turned on yet: the reveal asks for them.
  const page = await (await newContext({ ...PHONE, permissions: ["notifications"] })).newPage();
  await page.goto(`${baseURL}/daily`);
  await expect(page.getByText(`Daily #${DAY}`)).toBeVisible();
  // Before Start (#309): the initials face down, their length too, and the game's facts as chips.
  await expect(page.getByRole("img", { name: "Today's initials, hidden until you start" })).toBeVisible();
  await expect(page.getByRole("list", { name: "The Daily" }).getByRole("listitem")).toHaveText(["⏱️90 s", "🎯1 go", "🌍Same for everyone"]);
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const spaced = (await board.getAttribute("aria-label"))!;
  const { toFind, misspelt, bestKnownOther } = pickNames(aliases, spaced.replaceAll(" ", ""));
  const input = page.getByRole("textbox", { name: `A name that fits ${spaced}` });
  // Another player's game of today, with the best-known name the player won't find.
  const other = await createPlayer(baseURL!, "Other player");
  okBody(await other.api.post("/api/daily/games"), "starting another player's Daily");
  expect(okBody(await other.api.post("/api/daily/entries", { day: DAY, text: bestKnownOther }), "another player's entry")).toMatchObject({ result: "accepted" });
  const newestEntry = page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first();

  // One letter too many: a slip the server corrects, and Enter again accepts.
  await input.fill(misspelt);
  await input.press("Enter");
  await expect(page.getByText("Enter to accept", { exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${toFind}✓`);
  await input.fill(NOT_A_NAME);
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${NOT_A_NAME}not counted`);
  // A reload picks the game up where it stands: the same clock, the same entries.
  await page.reload();
  await expect(page.getByRole("list", { name: "Your entries" }).getByRole("listitem")).toHaveText([`${NOT_A_NAME}not counted`, `${toFind}✓`]);
  await shot(page, "daily-play", 300);

  await expect(yourNames(page)).toHaveText([toFind], { timeout: GAME_OVER_TIMEOUT_MS });
  // What others found comes first, with how many found it, and isn't listed again as missed.
  const othersFound = page.getByRole("region", { name: "Others found" }).getByRole("listitem");
  await expect(othersFound).toHaveText([`${bestKnownOther}found by 1`]);
  // On a phone the names come before the streak and the account cards (#329), so what others found starts on the first screen.
  const othersFoundHeading = page.getByRole("heading", { name: "Others found" });
  await expect(othersFoundHeading).toBeInViewport();
  expect((await othersFoundHeading.boundingBox())!.y).toBeLessThan((await streakTile(page).boundingBox())!.y);
  const missed = page.getByRole("region", { name: "Famous ones you missed" });
  await expect(missed.getByRole("listitem").first()).toBeVisible();
  await expect(missed.getByRole("button", { name: `Details: ${bestKnownOther}`, exact: true })).toHaveCount(0);
  const didNotCount = page.getByRole("region", { name: "Didn't count" });
  await didNotCount.getByRole("button", { name: `Details: ${NOT_A_NAME}` }).click();
  await didNotCount.getByRole("button", { name: `Should count: ${NOT_A_NAME}` }).click();
  await expect(didNotCount.getByRole("button", { name: `Reported: ${NOT_A_NAME}` })).toBeDisabled();
  // Spoiler-free: a blank tile per initial (never the initials), the count with the kind of name found as an emoji, and the streak.
  const tiles = "⬜".repeat(spaced.split(" ").length);
  const result = new RegExp(`^Initle #${DAY} ${tiles} · 1 name \\S+ · 🔥 1$`);
  await expect(shareText(page)).toHaveText(result);
  await expect(shareText(page)).not.toContainText(toFind);
  await expect(streakTile(page)).toHaveText("1Streak");
  await shot(page, "daily-result", 600);

  // Without friends, the reveal says so in one line. Then two friends (friends are both ways): one who played today's
  // Daily, one who hasn't.
  await page.getByText("No friends yet.").scrollIntoViewIfNeeded();
  await expect(page.getByText("No friends yet.")).toBeVisible();
  await shot(page, "daily-no-friends", 300);
  const me = okBody(await apiClient(baseURL!, { token: await storedToken(page) }).get("/api/me"), "the player");
  okBody(await other.api.post("/api/friends", { code: me.id }), "a friend who played");
  const newcomer = await createPlayer(baseURL!, "Newcomer");
  okBody(await newcomer.api.post("/api/friends", { code: me.id }), "a friend who hasn't played");

  // The shared link is the player's friend link naming the Daily: its preview is an image of this result.
  const linkPage = await fetch(`${baseURL}${sharedDailyResultPath(me.id, DAY)}`);
  // Absolute, on the host the link was opened on (wrangler dev answers as the production route's host).
  const linkHtml = await linkPage.text();
  expect(new URL(previewImageOf(linkHtml)!).pathname).toBe(dailyResultImagePath(DAY, me.id));
  expect(linkHtml).toContain(`property="og:title" content="Initle #${DAY}"`);
  const imageUrl = `${baseURL}${dailyResultImagePath(DAY, me.id)}`;
  const image = await fetch(imageUrl);
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  const preview = await (await newContext(PREVIEW)).newPage();
  await preview.goto(imageUrl);
  await shot(preview, "daily-result-preview");

  // Asked once on this phone: Not now is for good.
  const reminderCard = (on: Page) => on.getByRole("heading", { name: "🔔 Keep your streak going" });
  await reminderCard(page).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Turn on reminders" })).toBeVisible();
  await shot(page, "daily-reminder-card", 300);
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(reminderCard(page)).toHaveCount(0);
  await page.reload();
  await expect(shareText(page)).toHaveText(result);
  await expect(reminderCard(page)).toHaveCount(0);
  // Still there to turn on from the account sheet.
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("switch", { name: "Reminders", exact: true, checked: false })).toBeVisible();
  await shot(page, "account-reminders", 300);

  // The same player on an iPhone, in Safari: the game is over, with the same result, and Home says today's is done. Apple
  // allows web push only from the Home Screen, so the ask shows how to add Initle there instead of a button.
  const secondPhone = await (await newDeviceOf(newContext, await storedToken(page), { ...PHONE, userAgent: IPHONE_SAFARI_UA })).newPage();
  await secondPhone.goto(`${baseURL}/daily`);
  await expect(shareText(secondPhone)).toHaveText(result);
  await reminderCard(secondPhone).scrollIntoViewIfNeeded();
  await expect(secondPhone.getByText("Add Initle to your Home Screen to get reminders:")).toBeVisible();
  await expect(secondPhone.getByRole("button", { name: "Turn on reminders" })).toHaveCount(0);
  await shot(secondPhone, "daily-reminder-card-iphone", 300);
  await expect(yourNames(secondPhone)).toHaveText([toFind]);
  await expect(streakTile(secondPhone)).toHaveText("1Streak");
  // Me among my friends, and the friend who hasn't played last, as not yet. (The order by count is tested in
  // apps/web/test/friends-today-card.test.tsx: here every game reads as not over, #357.)
  const friendRows = secondPhone.getByRole("list", { name: "Today with friends" }).getByRole("listitem");
  await expect(friendRows).toHaveCount(3);
  await expect(friendRows.filter({ hasText: "(you)" })).toHaveCount(1);
  await expect(friendRows.last()).toHaveText(/Newcomer.*Not yet$/);
  await friendRows.last().scrollIntoViewIfNeeded();
  await shot(secondPhone, "daily-friends-today", 300);
  await expect(secondPhone.getByRole("button", { name: "Start" })).toHaveCount(0);
  await secondPhone.goto(`${baseURL}/`);
  await expect(secondPhone.getByText(/^🔥 \d+$/)).toHaveText("🔥 1");
  await expect(secondPhone.getByText("Done today. See you tomorrow!")).toBeVisible();
});
