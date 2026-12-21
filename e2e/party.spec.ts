// The real UI end to end: 3 phones and a stage screen play a full game; then the Daily and Solo.
import { assert, expect, test } from "./fixtures";
import type { BrowserContextOptions, Page } from "@playwright/test";

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** Pages that report their errors (uncaught, console errors other than WebSocket noise) into `errors`. */
function players(newContext: (o?: BrowserContextOptions) => Promise<import("@playwright/test").BrowserContext>, errors: string[]) {
  return async (name: string) => {
    const page = await (await newContext(phone)).newPage();
    page.on("dialog", (d) => d.accept()); // leave/kick confirmations
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !m.text().includes("WebSocket") && errors.push(`${name} console: ${m.text()}`));
    return page;
  };
}

test("3 phones and a stage screen play a full game", async ({ baseURL, newContext, shot }) => {
  test.setTimeout(300_000);
  const BASE = baseURL!;
  const errors: string[] = [];
  const newPlayer = players(newContext, errors);
  let n = 0;
  const snap = (page: Page, label: string) => shot(page, `party-${String(++n).padStart(2, "0")}-${label}`, 400);

  const host = await newPlayer("Ana");
  await host.goto(BASE);
  await snap(host, "home");
  await host.getByLabel("Your name").fill("Ana");
  // The name saves from Home itself (Save button), not only when entering a game.
  await host.getByRole("button", { name: "Save", exact: true }).click();
  await host.getByText("Saved").waitFor();
  await host.reload();
  assert((await host.getByLabel("Your name").inputValue()) === "Ana", "name wasn't saved from Home");
  assert((await host.getByRole("button", { name: "Save", exact: true }).count()) === 0, "Save shows with nothing to save");
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForURL(/\/r\/[A-Z]{4,5}$/);
  const code = host.url().split("/").pop()!;
  await host.getByText("Invite friends").waitFor();

  const guests: Page[] = [];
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
  const all = [host, ...guests];

  // Stage screen (TV)
  const tv = await (await newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  tv.on("pageerror", (e) => errors.push(`tv: ${e.message}`));
  await tv.goto(`${BASE}/stage/${code}`);
  await tv.getByText("Join on your phone at").waitFor();
  await snap(tv, "stage-lobby");

  // Host settings: 5 rounds, Crack and Fake
  await host.getByRole("button", { name: "5", exact: true }).click();
  assert((await host.getByText("+ Custom pack").count()) === 0, "The lobby still offers custom packs");
  await snap(host, "lobby");
  await host.getByRole("button", { name: "Start game" }).click();

  await tv.waitForTimeout(300);

  let rounds = 0;
  const snapped = new Set<string>();
  let sawFake = false;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const text = await host.evaluate(() => document.body.innerText);
    if (text.includes("Game over!")) break;

    if (text.includes("Which one is real?")) {
      sawFake = true;
      for (const p of all) {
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
      for (const [i, p] of all.entries()) {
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
    if ((await host.getByLabel("Your guess", { exact: true }).isVisible().catch(() => false)) || text.includes("This is your puzzle")) {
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
        assert(seats === 3, `expected 3 seats after reload, got ${seats}`);
      }
      // A wrong guess (shake) and a partial guess, then the host skips to keep the test fast.
      for (const p of all) {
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

  console.log(`rounds played via skip: ${rounds}, fake: ${sawFake}`);
  assert(errors.length === 0, "Page errors:\n" + errors.join("\n"));
  assert(sawFake, "Expected to see a fake round");
});

test("Daily and Solo through the UI; custom packs are gone", async ({ baseURL, newContext, shot }) => {
  const BASE = baseURL!;
  const errors: string[] = [];
  const solo = await players(newContext, errors)("solo");

  // Daily
  await solo.goto(`${BASE}/daily`);
  const dailyInput = solo.getByRole("textbox", { name: "Your guess" });
  await dailyInput.waitFor();
  await shot(solo, "party-daily", 400);
  for (let i = 0; i < 5; i++) {
    await dailyInput.fill("wrong guess " + i);
    await dailyInput.press("Enter");
    // Wait for the guess to land: Enter while the last one is still in flight is ignored (Daily.tsx, busy), and a
    // fixed pause lost a guess on a loaded CI runner.
    await expect(solo.getByRole("list", { name: "Your guesses" }).locator("li")).toHaveCount(i + 1, { timeout: 15000 });
  }
  await solo.getByText("Share result").waitFor();
  await shot(solo, "party-daily-done", 400);

  // Solo: start, a wrong guess, give up, next puzzle
  await solo.goto(`${BASE}/solo`);
  // World Cinema and World TV have no titles until their import: a pack with none is never offered.
  await solo.getByRole("group", { name: "India" }).waitFor();
  await expect(solo.getByRole("group", { name: "World" })).toHaveCount(0);
  await solo.getByRole("button", { name: "Start playing" }).click();
  const soloInput = solo.getByRole("textbox", { name: "Your guess" });
  await soloInput.waitFor();
  // Gibberish: the puzzle is random and a real phrase can lock one of its words ("not", "it" -> "+1 word", not "no match").
  await soloInput.fill("qzxjv wkqz");
  await soloInput.press("Enter");
  await solo.getByText("no match").waitFor();
  await shot(solo, "party-solo-playing", 400);
  await solo.getByRole("button", { name: "Give up and show the answer" }).click();
  await solo.getByText("The answer:").waitFor();
  await shot(solo, "party-solo-missed", 400);
  await solo.getByRole("button", { name: "Next puzzle ▸" }).click();
  await soloInput.waitFor();

  // Custom packs are gone: the old page is a 404.
  await solo.goto(`${BASE}/packs/new`);
  await solo.getByText("Page Not Found").waitFor();

  assert(errors.length === 0, "Page errors:\n" + errors.join("\n"));
});
