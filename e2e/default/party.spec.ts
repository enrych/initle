// The real UI end to end: 3 phones and a stage screen play a full game; then the Daily and Solo.
import { CONFIG, ROOM_CODE_RE } from "@initle/core";
import type { Page } from "@playwright/test";
import { TOUCH_PHONE, TV } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";

type Screen = "over" | "vote" | "write" | "play" | "between";

const GAME_ROUNDS = 5;
/** Lets each screen's entry animation finish before a review screenshot. */
const SCREENSHOT_SETTLE_MS = 400;

/** Pages that report their errors (uncaught, console errors other than WebSocket noise) into `errors`. */
function phones(newContext: NewContext, errors: string[]) {
  return async (name: string) => {
    const page = await (await newContext(TOUCH_PHONE)).newPage();
    // Leave and kick ask for confirmation.
    page.on("dialog", (dialog) => dialog.accept());
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
    page.on("console", (message) => message.type() === "error" && !message.text().includes("WebSocket") && errors.push(`${name} console: ${message.text()}`));
    return page;
  };
}

test("3 phones and a stage screen play a full game", async ({ baseURL, newContext, shot }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const newPhone = phones(newContext, errors);
  let shots = 0;
  const snap = (page: Page, label: string) => shot(page, `party-${String(++shots).padStart(2, "0")}-${label}`, SCREENSHOT_SETTLE_MS);

  const host = await newPhone("Ana");
  await saveNameFromHome(host, baseURL!, snap);
  const code = await createRoom(host);
  const guests = [await joinRoom(await newPhone("Ben"), baseURL!, code, "Ben"), await joinRoom(await newPhone("Cy"), baseURL!, code, "Cy")];
  const everyone = [host, ...guests];
  const tv = await (await newContext(TV)).newPage();
  tv.on("pageerror", (error) => errors.push(`tv: ${error.message}`));
  await tv.goto(`${baseURL}/stage/${code}`);
  await expect(tv.getByText("Join on your phone at")).toBeVisible();
  await snap(tv, "stage-lobby");

  await host.getByRole("button", { name: String(GAME_ROUNDS), exact: true }).click();
  await expect(host.getByText("+ Custom pack")).toHaveCount(0);
  await snap(host, "lobby");
  await host.getByRole("button", { name: "Start game" }).click();

  let crackRounds = 0;
  let sawFake = false;
  for (let screen = await currentScreen(host); screen !== "over"; screen = await currentScreen(host)) {
    if (screen === "vote") {
      sawFake = true;
      await voteOnEveryPhone(everyone, host, tv, snap);
    } else if (screen === "write") {
      await writeFakeOnEveryPhone(everyone, host, snap);
    } else if (screen === "play") {
      if (crackRounds === 0) await pauseChangeSettingsAndReconnect(host, guests, tv, snap);
      await guessAndSkip(everyone, host, tv, snap, crackRounds);
      if (crackRounds === 0) await turnTimersBackOn(host);
      crackRounds++;
      await expect(host.getByText("Round skipped")).toHaveCount(0, { timeout: 30_000 });
    } else {
      await waitForTheNextScreen(host);
    }
  }

  await snap(host, "final");
  await snap(tv, "stage-final");
  await host.getByRole("button", { name: "Play again" }).click();
  await expect(guests[0].getByText(/Waiting for Ana/)).toBeVisible();
  expect(errors).toEqual([]);
  expect(sawFake, "a fake round").toBe(true);
});

/** The name saves from Home itself (Save button), not only when entering a game. */
async function saveNameFromHome(page: Page, baseURL: string, snap: (page: Page, label: string) => Promise<void>) {
  await page.goto(baseURL);
  await snap(page, "home");
  await page.getByLabel("Your name").fill("Ana");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Ana");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
}

async function createRoom(host: Page) {
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForURL((url) => ROOM_CODE_RE.test(url.pathname.replace("/r/", "")));
  await expect(host.getByText("Invite friends")).toBeVisible();
  return host.url().split("/").pop()!;
}

async function joinRoom(page: Page, baseURL: string, code: string, name: string) {
  await page.goto(baseURL);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Room code").fill(code);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
  await expect(page.getByText(/Waiting for Ana/)).toBeVisible();
  return page;
}

/** What the host's phone shows now. */
async function currentScreen(host: Page): Promise<Screen> {
  if (await host.getByText("Game over!").isVisible()) return "over";
  if (await host.getByText("Which one is real?").isVisible()) return "vote";
  if (await host.getByRole("button", { name: "Submit fake" }).isVisible()) return "write";
  if ((await host.getByLabel("Your guess", { exact: true }).isVisible()) || (await host.getByText("This is your puzzle").isVisible())) return "play";
  return "between";
}

/** An intro, reveal or scoreboard: until the host's phone shows something else. */
async function waitForTheNextScreen(host: Page) {
  await expect.poll(() => currentScreen(host), { timeout: 30_000 }).not.toBe("between");
}

async function voteOnEveryPhone(everyone: Page[], host: Page, tv: Page, snap: (page: Page, label: string) => Promise<void>) {
  for (const page of everyone) {
    const options = page.locator("ul li button[aria-pressed]:not([disabled])");
    if ((await options.count()) > 0) await options.first().click();
  }
  await snap(host, "vote");
  await snap(tv, "stage-vote");
  await expect(host.getByText("Which one is real?")).toHaveCount(0, { timeout: 30_000 });
}

async function writeFakeOnEveryPhone(everyone: Page[], host: Page, snap: (page: Page, label: string) => Promise<void>) {
  await snap(host, "write");
  for (const [i, page] of everyone.entries()) {
    // This phone may still be on the previous screen when the host is already on this one: wait for its own letters
    // (reading them early gives none: an empty fake, and a Submit button that never enables).
    const letters = page.locator('[aria-label="Letter check"] span');
    await expect(letters.first()).toBeVisible();
    // An "&" tile (Thelma & Louise) is only matched by "&" or "and": "&ebzz" never fits.
    const fake = (await letters.allTextContents()).map((c, j) => (c === "&" ? "and" : `${c}${"aeiou"[j % 5]}${"bdgkm"[i]}zz`)).join(" ");
    await page.getByLabel("Your fake answer").fill(fake);
    await page.getByRole("button", { name: "Submit fake" }).click();
  }
  await expect(host.getByText("Which one is real?")).toBeVisible();
}

/**
 * The first guessing round: pause (everyone sees it, resume brings the round back), then mid-game settings (no timer,
 * so this round waits however slow the machine is; one more round), then a guest reloads and lands back in the same
 * seat. All while the round's clock still has time: after guesses on three phones a loaded machine could run it out.
 */
async function pauseChangeSettingsAndReconnect(host: Page, guests: Page[], tv: Page, snap: (page: Page, label: string) => Promise<void>) {
  await host.getByRole("button", { name: "Pause game" }).click();
  await expect(guests[1].getByRole("dialog", { name: "Game paused" })).toBeVisible();
  await expect(tv.getByRole("dialog", { name: "Game paused" })).toBeVisible();
  await snap(host, "paused");
  await snap(tv, "stage-paused");
  await host.getByRole("dialog", { name: "Game paused" }).getByRole("button", { name: "▶ Resume" }).click();
  await expect(guests[1].getByRole("dialog", { name: "Game paused" })).toHaveCount(0);

  await openGameSettings(host);
  await host.getByRole("radio", { name: /No timer/ }).click();
  await host.getByRole("button", { name: "More rounds" }).click();
  await snap(host, "settings-midgame");
  await host.getByRole("dialog", { name: "Game settings" }).getByRole("button", { name: "Close" }).click();

  await guests[0].reload();
  await expect(guests[0].getByText(/No timer · worth/).first()).toBeVisible();
  await expect(host.locator('[aria-label="Players"] li')).toHaveCount(3);
}

/** A wrong guess on every phone still guessing, then the host skips to keep the test fast. */
async function guessAndSkip(everyone: Page[], host: Page, tv: Page, snap: (page: Page, label: string) => Promise<void>, round: number) {
  for (const page of everyone) {
    const input = page.getByLabel("Your guess", { exact: true });
    if (!(await input.isVisible())) continue;
    await input.fill("the of and a");
    await input.press("Enter");
  }
  await snap(host, `play-${round}`);
  await snap(tv, `stage-play-${round}`);
  await host.getByRole("button", { name: "Menu" }).click();
  await host.getByRole("button", { name: "Skip this round" }).click();
  await expect(host.getByText("Round skipped")).toBeVisible();
  await snap(host, `reveal-${round}`);
}

/** Timers back on for the rest of the game, slower than before. */
async function turnTimersBackOn(host: Page) {
  await openGameSettings(host);
  await host.getByRole("radio", { name: /Relaxed/ }).click();
  await host.getByRole("dialog", { name: "Game settings" }).getByRole("button", { name: "Close" }).click();
}

async function openGameSettings(host: Page) {
  await host.getByRole("button", { name: "Menu" }).click();
  await host.getByRole("button", { name: "Game settings" }).click();
}

test("Daily and Solo through the UI; custom packs are gone", async ({ baseURL, newContext, shot }) => {
  const errors: string[] = [];
  const page = await phones(newContext, errors)("solo");

  await page.goto(`${baseURL}/daily`);
  const dailyInput = page.getByRole("textbox", { name: "Your guess" });
  await expect(dailyInput).toBeVisible();
  await shot(page, "party-daily", SCREENSHOT_SETTLE_MS);
  for (let i = 0; i < CONFIG.STAGES; i++) {
    await dailyInput.fill(`wrong guess ${i}`);
    await dailyInput.press("Enter");
    // Enter while the last guess is still in flight is ignored: wait for each to land.
    await expect(page.getByRole("list", { name: "Your guesses" }).locator("li")).toHaveCount(i + 1);
  }
  await expect(page.getByText("Share result")).toBeVisible();
  await shot(page, "party-daily-done", SCREENSHOT_SETTLE_MS);

  await page.goto(`${baseURL}/solo`);
  // World Cinema and World TV have no titles until their import: a pack with none is never offered.
  await expect(page.getByRole("group", { name: "India" })).toBeVisible();
  await expect(page.getByRole("group", { name: "World" })).toHaveCount(0);
  await page.getByRole("button", { name: "Start playing" }).click();
  const soloInput = page.getByRole("textbox", { name: "Your guess" });
  // Gibberish: the puzzle is random, and a real phrase could lock one of its words ("+1 word", not "no match").
  await soloInput.fill("qzxjv wkqz");
  await soloInput.press("Enter");
  await expect(page.getByText("no match")).toBeVisible();
  await shot(page, "party-solo-playing", SCREENSHOT_SETTLE_MS);
  await page.getByRole("button", { name: "Give up and show the answer" }).click();
  await expect(page.getByText("The answer:")).toBeVisible();
  await shot(page, "party-solo-missed", SCREENSHOT_SETTLE_MS);
  await page.getByRole("button", { name: "Next puzzle ▸" }).click();
  await expect(soloInput).toBeVisible();

  await page.goto(`${baseURL}/packs/new`);
  await expect(page.getByText("Page Not Found")).toBeVisible();
  expect(errors).toEqual([]);
});
