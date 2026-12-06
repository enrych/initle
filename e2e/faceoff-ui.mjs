// Browser test for a live face-off: Ada sees Bo online and challenges him, Bo gets the pop-up and
// accepts, both race the same puzzles with live scores, and both see the result (a 1-minute run).
// Usage: node e2e/faceoff-ui.mjs [baseUrl] [screenshotDir]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.argv[2] ?? "http://localhost:8787";
const SHOTS = process.argv[3] || null;
const fail = (msg) => {
  console.error(`FACEOFF UI E2E FAILED: ${msg}`);
  process.exit(1);
};
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/faceoff-${name}.png`, fullPage: true });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const device = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.addInitScript((n) => {
      if (!localStorage.getItem("initle:identity")) localStorage.setItem("initle:identity", JSON.stringify({ token: crypto.randomUUID().replaceAll("-", ""), name: n, avatar: "🦊" }));
    }, name);
    await page.goto(`${BASE}/friends`);
    await page.getByText("Your friend code").waitFor({ timeout: 15000 });
    return page;
  };
  const a = await device("Ada");
  const b = await device("Bo");
  const code = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("initle:me")).id);
  const codeB = await code(b);

  await a.getByLabel("Friend code").fill(codeB);
  await a.getByRole("button", { name: "Add", exact: true }).click();
  await a.getByText("Bo added").waitFor({ timeout: 10000 });

  // Bo just has Initle open on Home.
  await b.goto(`${BASE}/`);
  await b.getByText("Face-off a friend").waitFor({ timeout: 10000 });

  // Bo's socket may connect a moment after Ada's list loads: reload until he shows as online.
  const list = a.getByRole("list", { name: "Friends to challenge" });
  for (let tries = 0; ; tries++) {
    await a.goto(`${BASE}/faceoff`);
    await list.waitFor({ timeout: 15000 });
    if (await list.getByText("Online").isVisible().catch(() => false)) break;
    if (tries === 10) fail("Bo never showed as online");
    await a.waitForTimeout(1500);
  }
  await shot(a, "1-friends");
  await a.getByRole("button", { name: "Challenge Bo" }).click();
  await a.getByRole("dialog", { name: "Challenge Bo" }).waitFor();
  await a.getByRole("radio", { name: "1 min" }).click();
  await shot(a, "2-setup");
  await a.getByRole("button", { name: /Send challenge/ }).click();
  await a.getByText("Waiting for Bo…").waitFor({ timeout: 10000 });

  // Bo's pop-up.
  const invite = b.getByRole("dialog", { name: "Face-off!" });
  await invite.getByText("Ada challenged you").waitFor({ timeout: 10000 });
  await shot(b, "3-invite");
  await invite.getByRole("button", { name: "Accept & play" }).click();

  // Both race: live.
  await Promise.all([a.getByLabel("Your guess").waitFor({ timeout: 15000 }), b.getByLabel("Your guess").waitFor({ timeout: 15000 })]);
  const boardA = await a.getByRole("img").first().getAttribute("aria-label").catch(() => null);
  const boardB = await b.getByRole("img").first().getAttribute("aria-label").catch(() => null);
  if (boardA !== boardB) fail(`different first puzzles: ${boardA} vs ${boardB}`);
  await a.getByRole("button", { name: "Skip ▸" }).click();
  const answer = (await a.locator(".fixed .text-sm.font-bold").first().textContent({ timeout: 5000 }))?.trim();
  if (!answer) fail("no answer shown after skipping");
  await b.getByLabel("Your guess").fill(answer);
  await b.getByLabel("Your guess").press("Enter");
  await b.getByText(/Cracked! \+500/).waitFor({ timeout: 5000 });
  await a.waitForFunction(() => document.querySelector('[title="Bo"]')?.textContent?.trim().endsWith("1"), null, { timeout: 8000 });
  await shot(a, "4-live");

  // Time's up: both see the result.
  await b.getByText("YOU WIN!").waitFor({ timeout: 80000 });
  await a.getByText("BO WINS").waitFor({ timeout: 20000 });
  await shot(a, "5-result");
  if ((await a.getByRole("button", { name: /Rematch/ }).count()) === 0) fail("no rematch button");
  console.log("FACEOFF UI E2E OK");
} finally {
  await browser.close();
}
