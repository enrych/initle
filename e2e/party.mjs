// Browser end-to-end test: 3 phones + a stage screen play a full game through the real UI.
// Usage: node e2e/party.mjs [baseUrl] [screenshotDir]
import { createRequire } from "node:module";
// Resolved with require() so a globally installed Playwright (NODE_PATH) works too.
const { chromium } = createRequire(import.meta.url)("playwright");
import { mkdirSync } from "node:fs";
import { distinctClients } from "./client.mjs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const SHOTS = process.argv[3] ?? null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const browser = distinctClients(await chromium.launch());
const errors = [];
let shot = 0;

async function newPlayer(name) {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept()); // leave/kick confirmations
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("WebSocket") && errors.push(`${name} console: ${m.text()}`));
  return page;
}

async function snap(page, label) {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${String(++shot).padStart(2, "0")}-${label}.png` });
}

const host = await newPlayer("Ana");
await host.goto(BASE);
await snap(host, "home");
await host.getByLabel("Your name").fill("Ana");
// The name saves from Home itself (Save button), not only when entering a game.
await host.getByRole("button", { name: "Save", exact: true }).click();
await host.getByText("Saved").waitFor();
await host.reload();
if ((await host.getByLabel("Your name").inputValue()) !== "Ana") throw new Error("name wasn't saved from Home");
if ((await host.getByRole("button", { name: "Save", exact: true }).count()) !== 0) throw new Error("Save shows with nothing to save");
await host.getByRole("button", { name: "Create a room" }).click();
await host.waitForURL(/\/r\/[A-Z]{4,5}$/);
const code = host.url().split("/").pop();
await host.getByText("Invite friends").waitFor();
console.log("room", code);

const guests = [];
for (const name of ["Ben", "Cy"]) {
  const p = await newPlayer(name);
  await p.goto(BASE);
  await p.getByLabel("Your name").fill(name);
  await p.getByLabel("Room code").fill(code);
  await p.getByRole("button", { name: "Join", exact: true }).click();
  await p.waitForURL(new RegExp(`/r/${code}$`));
  await p.getByText(/Waiting for Ana/).waitFor();
  guests.push(p);
}
const players = [host, ...guests];

// Stage screen (TV)
const tvCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const tv = await tvCtx.newPage();
tv.on("pageerror", (e) => errors.push(`tv: ${e.message}`));
await tv.goto(`${BASE}/stage/${code}`);
await tv.getByText("Join on your phone at").waitFor();
await snap(tv, "stage-lobby");

// Host settings: 5 rounds, Crack and Fake
await host.getByRole("button", { name: "5", exact: true }).click();
if ((await host.getByText("+ Custom pack").count()) > 0) {
  console.error("The lobby still offers custom packs");
  process.exit(1);
}
await snap(host, "lobby");
await host.getByRole("button", { name: "Start game" }).click();

await tv.waitForTimeout(300);

async function phaseOf(page) {
  return page.evaluate(() => document.body.innerText);
}

let rounds = 0;
const snapped = new Set();
let sawFake = false;
const deadline = Date.now() + 240_000;
while (Date.now() < deadline) {
  const text = await phaseOf(host);
  if (text.includes("Game over!")) break;

  if (text.includes("Which one is real?")) {
    sawFake = true;
    for (const p of players) {
      const opts = p.locator("ul li button[aria-pressed]:not([disabled])");
      if ((await opts.count()) > 0) await opts.first().click();
    }
    await snap(host, "vote");
    await snap(tv, "stage-vote");
    await host.waitForFunction(() => !document.body.innerText.includes("Which one is real?"), null, { timeout: 30000 });
    continue;
  }
  if (await host.getByRole("button", { name: "Submit fake" }).isVisible().catch(() => false)) {
    await snap(host, "write");
    for (const [i, p] of players.entries()) {
      // This phone may still be on the previous screen when the host's already on this one: wait for its own letters
      // (reading them early gives [], an empty fake, and a Submit button that never enables).
      await p.locator('[aria-label="Letter check"] span').first().waitFor();
      const letters = await p.locator('[aria-label="Letter check"] span').allTextContents();
      // An "&" tile ("Thelma & Louise") is only matched by "&" or "and" (Fake.tsx, fitsInitials): "&ebzz" never fits.
      const fake = letters.map((c, j) => (c === "&" ? "and" : `${c}${"aeiou"[j % 5]}${"bdgkm"[i]}zz`)).join(" ");
      await p.getByLabel("Your fake answer").fill(fake);
      await p.getByRole("button", { name: "Submit fake" }).click();
    }
    await host.waitForFunction(() => document.body.innerText.includes("Which one is real?"), null, { timeout: 15000 });
    continue;
  }
  if (await host.getByLabel("Your guess", { exact: true }).isVisible().catch(() => false) || text.includes("This is your puzzle")) {
    // Round 0 comes first: the pause and the switch to No timer happen right as the round starts, while its clock still
    // has time. After guesses on three phones a loaded machine could run the round out before No timer applied.
    if (rounds === 0) {
      // Pause: everyone sees it, guesses are blocked, resume brings the round back.
      await host.getByRole("button", { name: "Pause game" }).click();
      await guests[1].getByRole("dialog", { name: "Game paused" }).waitFor();
      await tv.getByRole("dialog", { name: "Game paused" }).waitFor();
      await snap(host, "paused");
      await snap(tv, "stage-paused");
      await host.getByRole("dialog", { name: "Game paused" }).getByRole("button", { name: "▶ Resume" }).click();
      await guests[1].getByRole("dialog", { name: "Game paused" }).waitFor({ state: "detached" });
      // Change settings mid-game: no timer (so this round waits for the reload below however slow the machine is;
      // it applies at once), one more round. Relaxed comes back after the skip.
      await host.getByRole("button", { name: "Menu" }).click();
      await host.getByRole("button", { name: "Game settings" }).click();
      await host.getByRole("radio", { name: /No timer/ }).click();
      await host.getByRole("button", { name: "More rounds" }).click();
      await snap(host, "settings-midgame");
      await host.getByRole("dialog", { name: "Game settings" }).getByRole("button", { name: "Close" }).click();
      // Reconnect: a guest reloads mid-round and must land back in the same game with the same seat.
      await guests[0].reload();
      await guests[0].getByText(/No timer · worth/).first().waitFor({ timeout: 15000 });
      const seats = await host.locator('[aria-label="Players"] li').count();
      if (seats !== 3) throw new Error(`expected 3 seats after reload, got ${seats}`);
    }
    // A wrong guess (shake) and a partial guess, then the host skips to keep the test fast.
    for (const p of players) {
      const input = p.getByLabel("Your guess", { exact: true });
      if (await input.isVisible().catch(() => false)) {
        await input.fill("the of and a");
        await input.press("Enter");
      }
    }
    await snap(host, `play-${rounds}`);
    await snap(tv, `stage-play-${rounds}`);
    await host.getByRole("button", { name: "Menu" }).click();
    await host.getByRole("button", { name: "Skip this round" }).click();
    await host.waitForTimeout(300);
    await snap(host, `reveal-${rounds}`);
    rounds++;
    if (rounds === 1) {
      // Timers back on for the rest of the game, slower than before.
      await host.getByRole("button", { name: "Menu" }).click();
      await host.getByRole("button", { name: "Game settings" }).click();
      await host.getByRole("radio", { name: /Relaxed/ }).click();
      await host.getByRole("dialog", { name: "Game settings" }).getByRole("button", { name: "Close" }).click();
    }
    await host.waitForFunction(() => !document.body.innerText.includes("Round skipped"), null, { timeout: 30000 });
    continue;
  }
  if (text.includes("Leaderboard") && !snapped.has(`sb${rounds}`)) {
    snapped.add(`sb${rounds}`);
    await snap(host, "scoreboard");
  }
  await host.waitForTimeout(250);
}

await host.getByText("Game over!").waitFor({ timeout: 30000 });
await host.waitForTimeout(2600);
await snap(host, "final");
await snap(tv, "stage-final");
await host.getByRole("button", { name: "Play again" }).click();
await guests[0].getByText(/Waiting for Ana/).waitFor({ timeout: 10000 });

// Daily
const solo = await newPlayer("solo");
await solo.goto(`${BASE}/daily`);
const dailyInput = solo.getByRole("textbox", { name: "Your guess" });
await dailyInput.waitFor();
await snap(solo, "daily");
for (let i = 0; i < 5; i++) {
  await dailyInput.fill("wrong guess " + i);
  await dailyInput.press("Enter");
  await solo.waitForTimeout(400);
}
await solo.getByText("Share result").waitFor();
await snap(solo, "daily-done");

// Solo: start, a wrong guess, give up, next puzzle
await solo.goto(`${BASE}/solo`);
await solo.getByRole("button", { name: "Start playing" }).click();
const soloInput = solo.getByRole("textbox", { name: "Your guess" });
await soloInput.waitFor();
// Gibberish: the puzzle is random and a real phrase can lock one of its words ("not", "it" -> "+1 word", not "no match").
await soloInput.fill("qzxjv wkqz");
await soloInput.press("Enter");
await solo.getByText("no match").waitFor();
await snap(solo, "solo-playing");
await solo.getByRole("button", { name: "Give up and show the answer" }).click();
await solo.getByText("The answer:").waitFor();
await snap(solo, "solo-missed");
await solo.getByRole("button", { name: "Next puzzle ▸" }).click();
await soloInput.waitFor();

// Custom packs are gone: the old page is a 404.
await solo.goto(`${BASE}/packs/new`);
await solo.getByText("Page Not Found").waitFor();

console.log(`rounds played via skip: ${rounds}, fake: ${sawFake}`);
await browser.close();
if (errors.length) {
  console.error("Page errors:\n" + errors.join("\n"));
  process.exit(1);
}
if (!sawFake) {
  console.error("Expected to see a fake round");
  process.exit(1);
}
console.log("E2E OK");
