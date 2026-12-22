// "About this": a puzzle's blurb shows under the answer once it ends (Daily, Solo, a Classic reveal on phones and the
// stage screen), never before; a puzzle without one shows nothing. Global setup gives every puzzle a blurb (Movies'
// long enough to fold) except Idioms'.
import { CONFIG } from "@initle/core";
import type { Page } from "@playwright/test";
import { apiClient, newToken, okBody } from "../support/api";
import { TOUCH_PHONE, TV } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { joinRoom } from "../support/room-bot";
import { SOLO_KEY } from "../../apps/web/src/features/solo/soloRun";

/** Longer than two lines on a phone: such a blurb folds. */
const FOLDING_LENGTH = 140;
/** Draws until an Idioms puzzle without a blurb: one may be a recent Daily, which has one. */
const IDIOMS_DRAWS = 3;
const TEST_BLURB = /Test blurb for [a-z]+-\d+/;

const blurb = (page: Page) => page.getByTestId("about");
const guessInput = (page: Page) => page.getByRole("textbox", { name: "Your guess" });

test("Daily: the blurb shows on the result, not while playing", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(TOUCH_PHONE)).newPage();
  await page.goto(`${baseURL}/daily`);
  for (let i = 0; i < CONFIG.STAGES; i++) {
    await expect(blurb(page)).toHaveCount(0);
    await guessInput(page).fill(`qzxjv wkqz ${i}`);
    await guessInput(page).press("Enter");
    await expect(page.getByRole("list", { name: "Your guesses" }).locator("li")).toHaveCount(i + 1);
  }
  await expect(page.getByText("Share result")).toBeVisible();
  await expect(blurb(page)).toContainText("About this");
  await expect(blurb(page)).toContainText(TEST_BLURB);
  await shot(page, "about-daily", 600);
  // Reopened: the server's copy of the finished game has it too.
  await page.reload();
  await expect(blurb(page)).toContainText(TEST_BLURB);
});

test("Solo: a long blurb after the puzzle, folded until More, and gone on the next puzzle", async ({ baseURL, newContext, shot }) => {
  const page = await openSolo(newContext, baseURL!, "movies");
  await expect(blurb(page)).toHaveCount(0);
  const about = (await giveUp(page)).about ?? "";
  expect(about.length).toBeGreaterThan(FOLDING_LENGTH);
  await expect(blurb(page)).toContainText("About this");
  const more = blurb(page).getByRole("button", { name: "More" });
  await expect(more).toBeVisible();
  const text = blurb(page).locator("p").last();
  expect(await text.evaluate((el) => el.scrollHeight > el.clientHeight + 1), "the long blurb is folded").toBe(true);
  await shot(page, "about-solo-folded", 600);
  await more.click();
  await expect(more).toHaveCount(0);
  await expect(text).toHaveText(about);
  await shot(page, "about-solo-more", 300);
  await nextPuzzle(page);
  await expect(blurb(page)).toHaveCount(0);
});

test("Solo: a puzzle without a blurb shows none", async ({ baseURL, newContext, shot }) => {
  const page = await openSolo(newContext, baseURL!, "idioms");
  let draws = 1;
  while ((await giveUp(page)).about) {
    expect(draws++, "every Idioms puzzle drawn has a blurb").toBeLessThan(IDIOMS_DRAWS);
    await nextPuzzle(page);
  }
  await expect(blurb(page)).toHaveCount(0);
  await expect(page.getByText("About this")).toHaveCount(0);
  await shot(page, "about-solo-none", 600);
});

/** A Solo page playing only `pack`. */
async function openSolo(newContext: NewContext, baseURL: string, pack: string) {
  const context = await newContext(TOUCH_PHONE);
  await context.addInitScript(([key, packs]) => localStorage.setItem(key, JSON.stringify({ packs })), [SOLO_KEY, [pack]] as const);
  const page = await context.newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("button", { name: "Start playing" }).click();
  await expect(guessInput(page)).toBeVisible();
  return page;
}

/** Gives up on the current Solo puzzle: the server's reply. */
async function giveUp(page: Page): Promise<{ about?: string }> {
  const reply = page.waitForResponse((res) => res.url().endsWith("/api/solo/giveup"));
  await page.getByRole("button", { name: "Give up and show the answer" }).click();
  const body = await (await reply).json();
  await expect(page.getByText("The answer:")).toBeVisible();
  return body;
}

async function nextPuzzle(page: Page) {
  await page.getByRole("button", { name: "Next puzzle ▸" }).click();
  await expect(guessInput(page)).toBeVisible();
}

test("Classic: the blurb on the reveal, on a phone and the stage screen, not during the round", async ({ baseURL, newContext, shot }) => {
  const { code } = okBody(await apiClient(baseURL!).post("/api/rooms"), "create a room");
  // The host is a bot: Movies only, untimed (the reveal waits for Next).
  const host = await joinRoom(baseURL!, code, { name: "Host", token: newToken() });
  host.send({ type: "settings", packs: ["movies"], crack: true, fake: false, speed: "untimed" });
  await host.waitForView((view) => view.settings.packs.join() === "movies" && !view.settings.fake, "settings");
  const phone = await joinFromPhone(newContext, baseURL!, code, "Ben");
  const tv = await (await newContext(TV)).newPage();
  await tv.goto(`${baseURL}/stage/${code}`);
  await expect(tv.getByText("Join on your phone at")).toBeVisible();
  await host.waitForView((view) => view.players.length === 2, "Ben seated");

  host.send({ type: "start" });
  await host.waitForView((view) => view.phase === "play", "play");
  await expect(phone.getByLabel("Your guess", { exact: true })).toBeVisible();
  for (const page of [phone, tv]) await expect(blurb(page)).toHaveCount(0);
  // The reveal's timer is fixed (and sped up here): paused right away, so the pages can be checked at leisure.
  host.send({ type: "skip" });
  host.send({ type: "pause" });
  const reveal = await host.waitForView((view) => view.phase === "reveal" && view.paused, "paused reveal");
  expect(reveal.reveal?.about).toEqual(expect.any(String));
  for (const page of [phone, tv]) {
    await expect(blurb(page)).toContainText("About this");
    await expect(blurb(page)).toContainText(/Test blurb for movies-\d+/);
  }
  // The stage screen has nothing to tap: never folded.
  await expect(blurb(tv).getByRole("button", { name: "More" })).toHaveCount(0);
  host.send({ type: "resume" });
  await expect(phone.getByRole("dialog", { name: "Game paused" })).toHaveCount(0);
  // Once the answer has typed out, before the (sped-up) reveal ends.
  await Promise.all([shot(phone, "about-reveal-phone", 1100), shot(tv, "about-reveal-stage", 1100)]);
  host.close();
});

async function joinFromPhone(newContext: NewContext, baseURL: string, code: string, name: string) {
  const page = await (await newContext(TOUCH_PHONE)).newPage();
  await page.goto(baseURL);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Room code").fill(code);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`));
  return page;
}
