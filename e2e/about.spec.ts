// "About this" (#92): a puzzle's blurb shows under the answer once it ends (Daily, Solo, a Classic reveal on phones
// and the stage screen), never before; a puzzle without one shows nothing. Global setup gives every puzzle a blurb
// (Movies' long enough to fold) except Idioms'.
import type { BrowserContextOptions, Page } from "@playwright/test";
import { assert, expect, fetch, sleep, test, WebSocket } from "./fixtures";

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const about = (page: Page) => page.getByTestId("about");

test("Daily: the blurb shows on the result, not while playing", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(phone)).newPage();
  await page.goto(`${baseURL}/daily`);
  const input = page.getByRole("textbox", { name: "Your guess" });
  for (let i = 0; i < 5; i++) {
    await input.fill("qzxjv wkqz " + i);
    await input.press("Enter");
    await expect(page.getByRole("list", { name: "Your guesses" }).locator("li")).toHaveCount(i + 1, { timeout: 15000 });
    if (i < 4) await expect(about(page)).toHaveCount(0);
  }
  await page.getByText("Share result").waitFor();
  await expect(about(page)).toContainText("About this");
  await expect(about(page)).toContainText(/Test blurb for [a-z]+-\d+/);
  await shot(page, "about-daily", 600);
  // Reopened: the server's copy of the finished game has it too.
  await page.reload();
  await expect(about(page)).toContainText(/Test blurb for [a-z]+-\d+/);
});

/** A Solo page playing only `pack`. */
async function soloOf(newContext: (o?: BrowserContextOptions) => Promise<import("@playwright/test").BrowserContext>, baseURL: string, pack: string) {
  const ctx = await newContext(phone);
  await ctx.addInitScript((p) => localStorage.setItem("initle:solo", JSON.stringify({ packs: [p] })), pack);
  const page = await ctx.newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("button", { name: "Start playing" }).click();
  await page.getByRole("textbox", { name: "Your guess" }).waitFor();
  return page;
}

/** Give up on the current Solo puzzle: the server's reply. */
async function giveUp(page: Page) {
  const reply = page.waitForResponse((r) => r.url().endsWith("/api/solo/giveup"));
  await page.getByRole("button", { name: "Give up and show the answer" }).click();
  const body = await (await reply).json();
  await page.getByText("The answer:").waitFor();
  return body;
}

test("Solo: the blurb after each puzzle, folded when long; none when the puzzle has none", async ({ baseURL, newContext, shot }) => {
  const movies = await soloOf(newContext, baseURL!, "movies");
  await expect(about(movies)).toHaveCount(0);
  const { about: blurb } = await giveUp(movies);
  assert(typeof blurb === "string" && blurb.length > 140, "a Movies puzzle came without its long blurb: " + blurb);
  await expect(about(movies)).toContainText("About this");
  const more = about(movies).getByRole("button", { name: "More" });
  await expect(more).toBeVisible();
  // Folded: two lines of text, not the whole of it.
  const text = about(movies).locator("p").last();
  const folded = await text.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
  assert(folded, "a long blurb isn't folded");
  await shot(movies, "about-solo-folded", 600);
  await more.click();
  await expect(more).toHaveCount(0);
  await expect(text).toHaveText(blurb);
  await shot(movies, "about-solo-more", 300);
  // The next puzzle starts without it.
  await movies.getByRole("button", { name: "Next puzzle ▸" }).click();
  await movies.getByRole("textbox", { name: "Your guess" }).waitFor();
  await expect(about(movies)).toHaveCount(0);

  // Idioms have none (bar a recent Daily's: then the next one).
  const idioms = await soloOf(newContext, baseURL!, "idioms");
  for (let tries = 0; ; tries++) {
    const res = await giveUp(idioms);
    if (!res.about) break;
    assert(tries < 3, "every Idioms puzzle drawn has a blurb");
    await idioms.getByRole("button", { name: "Next puzzle ▸" }).click();
    await idioms.getByRole("textbox", { name: "Your guess" }).waitFor();
  }
  await expect(about(idioms)).toHaveCount(0);
  await expect(idioms.getByText("About this")).toHaveCount(0);
  await shot(idioms, "about-solo-none", 600);
});

test("Classic: the blurb on the reveal, on a phone and the stage screen, not during the round", async ({ baseURL, newContext, shot }) => {
  const BASE = baseURL!;
  const { code } = await (await fetch(`${BASE}/api/rooms`, { method: "POST" })).json();
  // The host is a bot: Movies only, untimed (the reveal waits for Next).
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`);
  let view: any = null;
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data));
    if (m.type === "view") view = m.view;
  });
  await new Promise((r) => ws.addEventListener("open", r));
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  const until = async (fn: () => unknown, label: string) => {
    for (let i = 0; i < 300 && !fn(); i++) await sleep(50);
    assert(fn(), "timed out waiting for " + label);
  };
  send({ type: "join", token: `about-host-${code}`, name: "Host", avatar: "🦊" });
  await until(() => view?.me, "host join");
  send({ type: "settings", packs: ["movies"], crack: true, fake: false, speed: "untimed" });
  await until(() => view.settings.packs.join() === "movies" && !view.settings.fake, "settings");

  const player = await (await newContext(phone)).newPage();
  await player.goto(BASE);
  await player.getByLabel("Your name").fill("Ben");
  await player.getByLabel("Room code").fill(code);
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await player.waitForURL(new RegExp(`/r/${code}$`));
  const tv = await (await newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  await tv.goto(`${BASE}/stage/${code}`);
  await tv.getByText("Join on your phone at").waitFor();
  await until(() => view.players.length === 2, "player seated");

  send({ type: "start" });
  await until(() => view.phase === "play", "play");
  await player.getByLabel("Your guess", { exact: true }).waitFor();
  await expect(about(player)).toHaveCount(0);
  await expect(about(tv)).toHaveCount(0);
  // The reveal's timer is fixed (and sped up here): paused right away, so the pages can be checked at leisure.
  send({ type: "skip" });
  send({ type: "pause" });
  await until(() => view.phase === "reveal" && view.paused, "paused reveal");
  assert(typeof view.reveal.about === "string", "the reveal has no blurb: " + JSON.stringify(view.reveal));
  for (const page of [player, tv]) {
    await expect(about(page)).toContainText("About this");
    await expect(about(page)).toContainText(/Test blurb for movies-\d+/);
  }
  // The stage screen has nothing to tap: never folded.
  await expect(about(tv).getByRole("button", { name: "More" })).toHaveCount(0);
  send({ type: "resume" });
  await player.getByRole("dialog", { name: "Game paused" }).waitFor({ state: "detached" });
  // Once the answer has typed out, before the (sped-up) reveal ends.
  await Promise.all([shot(player, "about-reveal-phone", 1100), shot(tv, "about-reveal-stage", 1100)]);
  ws.close();
});
