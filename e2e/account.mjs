// Browser end-to-end test for signing in: the profile button, Continue with Google (against a stand-in
// for Google on PORTS.google, like e2e/google.mjs), signing in on a second device, and signing out.
// The Worker must run with the GOOGLE_* test settings that scripts/e2e.sh passes.
// Usage: node e2e/account.mjs [baseUrl] [screenshotDir]
import { randomBytes } from "node:crypto";
import { distinctClients } from "./client.mjs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { PORTS } from "./ports.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.argv[2] ?? "http://localhost:8787";
const SHOTS = process.argv[3] || null;
const fail = (msg) => {
  console.error(`ACCOUNT E2E FAILED: ${msg}`);
  process.exit(1);
};
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/account-${name}.png`, fullPage: true });

// The stand-in signs everyone in as the same Google account, unique to this run.
const GOOGLE_USER = `browser-${randomBytes(4).toString("hex")}`;
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const stub = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORTS.google}`);
  if (url.pathname === "/auth") {
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.search = new URLSearchParams({ code: GOOGLE_USER, state: url.searchParams.get("state") }).toString();
    res.writeHead(302, { location: back.toString() }).end();
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const code = new URLSearchParams(body).get("code");
    const claims = { iss: "https://accounts.google.com", aud: "test-client", sub: code, exp: Math.floor(Date.now() / 1000) + 600 };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id_token: `${b64url({ alg: "none" })}.${b64url(claims)}.x` }));
  });
});
await new Promise((r) => stub.listen(PORTS.google, r));

const myCode = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("initle:me") ?? "null")?.id);

/** Today's answer, learnt the way a player would: a throwaway account fails the Daily. */
async function todaysAnswer() {
  const { day } = await (await fetch(`${BASE}/api/daily`)).json();
  const headers = { "content-type": "application/json", "x-initle-token": randomBytes(18).toString("hex") };
  let res = {};
  for (let i = 0; i < 6 && !res.done; i++) res = await (await fetch(`${BASE}/api/daily/guess`, { method: "POST", headers, body: JSON.stringify({ day, guess: "qqq zzz" }) })).json();
  if (!res.answer) fail("couldn't learn today's answer " + JSON.stringify(res));
  return res.answer;
}

async function device(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  return ctx.newPage();
}

const browser = distinctClients(await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined }));
try {
  // Device A plays the Daily page as a guest, then saves its player with Google from the corner button.
  const a = await device(browser);
  await a.goto(`${BASE}/`);
  await a.getByRole("button", { name: "Sign in" }).waitFor({ timeout: 15000 });
  await shot(a, "0-home");
  await a.waitForTimeout(800); // logo drop-in animation
  // On Home, sign-in sits under the name field, clear of the logo.
  const btn = await a.getByRole("button", { name: "Sign in" }).boundingBox();
  const logo = await a.getByRole("img", { name: "Initle" }).first().boundingBox();
  const nameField = await a.getByRole("textbox").first().boundingBox();
  if (!btn || !logo || !nameField) fail("home is missing the sign-in button, logo or name field");
  if (btn.y < logo.y + logo.height) fail("sign-in button is not below the logo");
  if (btn.y < nameField.y + nameField.height) fail("sign-in button is not under the name field");
  await a.getByText("Guest · your scores stay on this device").waitFor();
  if ((await a.getByText("How it works").count()) + (await a.getByRole("list", { name: "How it works" }).count()) > 0) fail("home still shows the how-it-works tiles");
  // When the Daily resets, in the player's own time (#91), on Home and on the Daily before playing.
  const resetLine = /^New puzzle at midnight · in (\d+ h )?\d+ m$|under a minute$/;
  if (!resetLine.test((await a.getByTestId("daily-reset").textContent()) ?? "")) fail("home doesn't say when the Daily resets");
  await a.goto(`${BASE}/daily`);
  await a.getByTestId("daily-clock").waitFor();
  if (!resetLine.test((await a.getByTestId("daily-clock").locator("p").last().textContent()) ?? "")) fail("the Daily doesn't say when it resets");
  await a.getByRole("button", { name: "Sign in" }).click();
  await a.getByRole("dialog", { name: "Save your progress" }).waitFor();
  await shot(a, "1-sheet");
  const codeA = await myCode(a);
  if (!codeA) fail("device A has no player before signing in");
  await a.getByRole("button", { name: "Continue with Google" }).click();
  // Back on the page sign-in started from.
  await a.waitForURL(/\/daily$/, { timeout: 15000 });
  await a.getByText(/Signed in\. Playing as/).waitFor({ timeout: 15000 });
  if ((await myCode(a)) !== codeA) fail("saving with Google changed device A's player");
  await a.getByRole("button", { name: "Your account" }).click();
  await a.getByText(/Signed in with Google/).waitFor();
  await shot(a, "2-signed-in");
  await a.keyboard.press("Escape");
  await a.goto(`${BASE}/`);
  await a.getByText("✓ Saved with Google").waitFor({ timeout: 15000 });
  await a.waitForTimeout(800);
  await shot(a, "2b-home-signed-in");

  // Device B is a different guest; continuing with the same Google account switches it to A's player.
  const b = await device(browser);
  await b.goto(`${BASE}/friends`);
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });
  const guestB = await myCode(b);
  if (guestB === codeA) fail("device B started as player A");
  await b.getByRole("button", { name: "Sign in" }).click();
  await b.getByRole("button", { name: "Continue with Google" }).click();
  await b.getByText(/Signed in\. Playing as/).waitFor({ timeout: 15000 });
  await b.waitForTimeout(500);
  if ((await myCode(b)) !== codeA) fail("device B didn't switch to player A");
  if ((await b.getByText(codeA, { exact: true }).count()) === 0) fail("device B doesn't show A's friend code");
  await shot(b, "3-second-device");

  // Today's Daily belongs to the account (#50): progress made on A shows on B, and once finished it's finished everywhere.
  const answer = await todaysAnswer();
  const firstWord = answer.split(/\s+/)[0];
  const guesses = (page) => page.getByRole("list", { name: "Your guesses" });
  await a.goto(`${BASE}/daily`);
  await a.getByPlaceholder("Your guess").fill(firstWord);
  await a.getByPlaceholder("Your guess").press("Enter");
  await guesses(a).getByText(/\+\d+ words?/).waitFor({ timeout: 15000 });
  await b.goto(`${BASE}/daily`);
  await guesses(b).getByText(firstWord).waitFor({ timeout: 15000 });
  if (!(await guesses(b).getByText(/\+\d+ words?/).count())) fail("device B doesn't show the words A found");
  await b.getByText(/4 guesses left/).waitFor();
  await shot(b, "3b-daily-progress-on-second-device");
  // B finishes. A's page still shows the game in progress: its next guess gets the finished game, not a new guess.
  await b.getByPlaceholder("Your guess").fill(answer);
  await b.getByPlaceholder("Your guess").press("Enter");
  await b.getByText("Solved in 2!").waitFor({ timeout: 15000 });
  await a.getByPlaceholder("Your guess").fill("qqq zzz");
  await a.getByPlaceholder("Your guess").press("Enter");
  await a.getByText("Solved in 2!").waitFor({ timeout: 15000 });
  await a.reload();
  await a.getByText("Solved in 2!").waitFor({ timeout: 15000 });
  await a.getByText(answer, { exact: true }).first().waitFor();
  if (await a.getByPlaceholder("Your guess").count()) fail("device A can play the Daily again after finishing it");
  await shot(a, "3c-daily-finished-on-first-device");
  // Re-sending the final guess (twice at once) counts nothing again: result, streak.
  const tokenA = await a.evaluate(() => JSON.parse(localStorage.getItem("initle:identity")).token);
  const headersA = { "content-type": "application/json", "x-initle-token": tokenA };
  const { day } = await (await fetch(`${BASE}/api/daily`)).json();
  const resent = await Promise.all(
    [0, 1].map(async () => (await fetch(`${BASE}/api/daily/guess`, { method: "POST", headers: headersA, body: JSON.stringify({ day, guess: answer, made: 1 }) })).json()),
  );
  if (!resent.every((r) => r.done && r.solved && r.stage === 1 && r.counted === false)) fail("re-sent final guess " + JSON.stringify(resent));
  const board = await (await fetch(`${BASE}/api/leaderboard?day=${day}`, { headers: headersA })).json();
  if (board.me?.today?.guesses !== 2 || !board.me.today.solved) fail("the account's result changed " + JSON.stringify(board.me));
  const meA = await (await fetch(`${BASE}/api/me`, { headers: headersA })).json();
  if (meA.streak !== 1 || meA.best !== 1) fail("the streak counted twice " + JSON.stringify(meA));
  await b.goto(`${BASE}/friends`);
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });

  // Signing out gives device B a fresh guest; A's player is untouched.
  await b.getByRole("button", { name: "Your account" }).click();
  await b.getByRole("button", { name: "Sign out" }).click();
  await b.getByRole("button", { name: "Sign in" }).waitFor({ timeout: 15000 });
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });
  await b.waitForTimeout(500);
  const afterOut = await myCode(b);
  if (!afterOut || afterOut === codeA) fail(`device B after signing out is ${afterOut}, expected a new guest`);
  await a.reload();
  await a.getByRole("button", { name: "Your account" }).waitFor({ timeout: 15000 });
  if ((await myCode(a)) !== codeA) fail("device A lost its player when device B signed out");
  await shot(b, "4-signed-out");

  // Another account plays its own Daily: B's new guest (whose browser still holds A's finished game) and an incognito window.
  const incognito = await device(browser);
  for (const page of [b, incognito]) {
    await page.goto(`${BASE}/daily`);
    await page.getByPlaceholder("Your guess").fill("qqq zzz");
    await page.getByPlaceholder("Your guess").press("Enter");
    await page.getByText(/4 guesses left/).waitFor({ timeout: 15000 });
    if ((await guesses(page).locator("li").count()) !== 1) fail("a new account didn't start its own Daily");
  }
  const codeI = await myCode(incognito);
  if (!codeI || codeI === codeA || codeI === afterOut) fail(`the incognito window plays as ${codeI}`);

  // Deleting the account (#105): the incognito player befriends A, then A deletes itself from the account sheet.
  const tokenI = await incognito.evaluate(() => JSON.parse(localStorage.getItem("initle:identity")).token);
  const headersI = { "content-type": "application/json", "x-initle-token": tokenI };
  const befriend = await fetch(`${BASE}/api/friends`, { method: "POST", headers: headersI, body: JSON.stringify({ code: codeA }) });
  if (!befriend.ok) fail("couldn't befriend A " + (await befriend.text()));
  const friendCodes = async () => (await (await fetch(`${BASE}/api/friends`, { headers: headersI })).json()).players.map((p) => p.id);
  if (!(await friendCodes()).includes(codeA)) fail("A isn't on the incognito player's friends board");
  await a.goto(`${BASE}/`);
  await a.getByRole("button", { name: "Your account" }).first().click();
  await a.getByRole("button", { name: "Delete my account" }).click();
  const confirm = a.getByRole("alertdialog", { name: "Delete your account?" });
  await confirm.getByText("This can't be undone").waitFor();
  await confirm.getByText("your Google sign-in, on every device").waitFor();
  await shot(a, "6-delete-confirm");
  // "Keep it" backs out without deleting.
  await confirm.getByRole("button", { name: "Keep it" }).click();
  if ((await fetch(`${BASE}/api/players/${codeA}`)).status !== 200) fail("backing out deleted the account");
  await a.getByRole("button", { name: "Delete my account" }).click();
  const deleted = a.waitForResponse((r) => new URL(r.url()).pathname === "/api/me" && r.request().method() === "DELETE");
  await a.getByRole("button", { name: "Delete forever" }).click();
  if ((await deleted).status() !== 200) fail("DELETE /api/me failed");
  // The page starts again as a brand-new guest: new token, new player, nothing of A left on this device.
  await a.getByText("Guest · your scores stay on this device").waitFor({ timeout: 15000 });
  await a.waitForTimeout(800);
  const after = await a.evaluate(() => ({ token: JSON.parse(localStorage.getItem("initle:identity")).token, keys: Object.keys(localStorage) }));
  if (after.token === tokenA) fail("the device kept its token after deleting the account");
  const codeNew = await myCode(a);
  if (!codeNew || codeNew === codeA) fail(`after deleting, device A plays as ${codeNew}`);
  if (after.keys.includes("initle:daily")) fail("the device kept A's Daily after deleting the account");
  await shot(a, "7-deleted");
  // Gone for everyone: no public profile, off the friend's board, off today's leaderboard.
  if ((await fetch(`${BASE}/api/players/${codeA}`)).status !== 404) fail("A's profile is still there");
  if ((await friendCodes()).includes(codeA)) fail("A is still on the friend's board");
  const boardAfter = await (await fetch(`${BASE}/api/leaderboard?day=${day}`, { headers: headersI })).json();
  if (boardAfter.top.some((r) => r.id === codeA)) fail("A is still on the leaderboard");
  // The old token (device A's, and the sign-in B used) is a stranger now: it would start a new, empty player.
  const meOld = await (await fetch(`${BASE}/api/me`, { headers: headersA })).json();
  if (!meOld || meOld.id === codeA || meOld.streak !== 0) fail("the old token still reaches A " + JSON.stringify(meOld));

  // Over the new-player limit (#44), a visitor quietly plays on as a guest without a player: no failing requests.
  // Spend one client IP's budget (as Cloudflare's edge sets it, wrangler dev passes it through), then browse from it.
  // (The budget, 300 new accounts a minute per IP, refills when the limiter's minute ends, so only the first visit is sure to be over it.)
  const ip = `192.0.2.${Math.floor(Math.random() * 250) + 1}`;
  for (let i = 0; i < 700; i++) {
    const r = await fetch(`${BASE}/api/me`, { headers: { "x-initle-token": randomBytes(16).toString("hex"), "cf-connecting-ip": ip } });
    if ((await r.json()) === null) break;
  }
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, clientIp: ip });
  const c = await cctx.newPage();
  const bad = [];
  c.on("console", (m) => m.type() === "error" && bad.push(m.text()));
  c.on("pageerror", (e) => bad.push(e.message));
  c.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  const firstMe = c.waitForResponse((r) => new URL(r.url()).pathname === "/api/me" && r.request().method() === "GET").then((r) => r.json());
  await c.goto(`${BASE}/`);
  await c.getByLabel("Your name").waitFor({ timeout: 15000 });
  await c.waitForTimeout(800);
  await c.getByLabel("Your name").fill("Capped");
  await c.getByRole("button", { name: "Save", exact: true }).click();
  await c.goto(`${BASE}/daily`);
  await c.getByRole("textbox").first().fill("qqq zzz");
  await c.keyboard.press("Enter");
  await c.waitForTimeout(1500);
  await c.goto(`${BASE}/play`);
  await c.getByRole("button", { name: "Create a room" }).waitFor({ timeout: 15000 });
  await c.waitForTimeout(800);
  if ((await firstMe) !== null) fail("the capped visitor's first visit made a player");
  if (bad.length) fail(`a capped visitor saw errors: ${bad.join(" | ")}`);

  // The startup GET /api/me never answers (#72): after a few seconds every screen goes on in quiet guest mode.
  const hctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await hctx.route(
    (u) => u.pathname === "/api/me",
    (route) => (route.request().method() === "GET" ? undefined : route.continue()), // GET: left hanging
  );
  const h = await hctx.newPage();
  const crashed = [];
  h.on("pageerror", (e) => crashed.push(e.message));
  await h.goto(`${BASE}/friends`);
  await h.getByText("Can't reach the server right now").waitFor({ timeout: 10000 });
  await h.goto(`${BASE}/daily`);
  await h.getByPlaceholder("Your guess").fill("qqq zzz");
  await h.getByPlaceholder("Your guess").press("Enter");
  await h.getByText(/4 guesses left/).waitFor({ timeout: 15000 });
  await h.goto(`${BASE}/`);
  await h.getByLabel("Your name").fill("Slow");
  await h.getByRole("button", { name: "Create a room" }).click();
  await h.waitForURL(/\/r\/[A-Z]{4,5}$/, { timeout: 15000 });
  await h.getByText("Invite friends").waitFor({ timeout: 15000 });
  await shot(h, "5-me-hangs");
  if (crashed.length) fail(`with /api/me hanging the app crashed: ${crashed.join(" | ")}`);
  await hctx.close();

  console.log("ACCOUNT E2E OK");
} finally {
  await browser.close();
  stub.close();
}
