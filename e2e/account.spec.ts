// Signing in, in the browser: the profile button, Continue with Google (the `google` stand-in signs everyone in as
// one Google account, unique to the test), signing in on a second device, signing out, deleting the account; and a
// visitor over the new-player limit, and one whose GET /api/me never answers, browsing on quietly as guests.
import { assert, fetch, newToken, storedMe, storedToken, test, todaysAnswer } from "./fixtures";

const phone = { viewport: { width: 390, height: 844 } };
const myCode = async (page: import("@playwright/test").Page) => (await storedMe(page))?.id;

test("Google sign-in across devices, the account's Daily, signing out, deleting the account", async ({ baseURL, newContext, shot, google: _google }) => {
  const BASE = baseURL!;
  const device = async () => (await newContext(phone)).newPage();

  // Device A plays the Daily page as a guest, then saves its player with Google from the corner button.
  const a = await device();
  await a.goto(`${BASE}/`);
  await a.getByRole("button", { name: "Sign in" }).waitFor({ timeout: 15000 });
  await shot(a, "account-0-home");
  await a.waitForTimeout(800); // logo drop-in animation
  // On Home, sign-in sits under the name field, clear of the logo.
  const btn = await a.getByRole("button", { name: "Sign in" }).boundingBox();
  const logo = await a.getByRole("img", { name: "Initle" }).first().boundingBox();
  const nameField = await a.getByRole("textbox").first().boundingBox();
  assert(btn && logo && nameField, "home is missing the sign-in button, logo or name field");
  assert(btn.y >= logo.y + logo.height, "sign-in button is not below the logo");
  assert(btn.y >= nameField.y + nameField.height, "sign-in button is not under the name field");
  await a.getByText("Guest · your scores stay on this device").waitFor();
  assert((await a.getByText("How it works").count()) + (await a.getByRole("list", { name: "How it works" }).count()) === 0, "home still shows the how-it-works tiles");
  // When the Daily resets, in the player's own time (#91), on Home and on the Daily before playing.
  const resetLine = /^New puzzle at midnight · in (\d+ h )?\d+ m$|under a minute$/;
  assert(resetLine.test((await a.getByTestId("daily-reset").textContent()) ?? ""), "home doesn't say when the Daily resets");
  await a.goto(`${BASE}/daily`);
  await a.getByTestId("daily-clock").waitFor();
  assert(resetLine.test((await a.getByTestId("daily-clock").locator("p").last().textContent()) ?? ""), "the Daily doesn't say when it resets");
  await a.getByRole("button", { name: "Sign in" }).click();
  await a.getByRole("dialog", { name: "Save your progress" }).waitFor();
  await shot(a, "account-1-sheet");
  const codeA = await myCode(a);
  assert(codeA, "device A has no player before signing in");
  await a.getByRole("button", { name: "Continue with Google" }).click();
  // Back on the page sign-in started from.
  await a.waitForURL(/\/daily$/, { timeout: 15000 });
  await a.getByText(/Signed in\. Playing as/).waitFor({ timeout: 15000 });
  assert((await myCode(a)) === codeA, "saving with Google changed device A's player");
  await a.getByRole("button", { name: "Your account" }).click();
  await a.getByText(/Signed in with Google/).waitFor();
  await shot(a, "account-2-signed-in");
  await a.keyboard.press("Escape");
  await a.goto(`${BASE}/`);
  await a.getByText("✓ Saved with Google").waitFor({ timeout: 15000 });
  await a.waitForTimeout(800);
  await shot(a, "account-2b-home-signed-in");

  // Device B is a different guest; continuing with the same Google account switches it to A's player.
  const b = await device();
  await b.goto(`${BASE}/friends`);
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });
  const guestB = await myCode(b);
  assert(guestB !== codeA, "device B started as player A");
  await b.getByRole("button", { name: "Sign in" }).click();
  await b.getByRole("button", { name: "Continue with Google" }).click();
  await b.getByText(/Signed in\. Playing as/).waitFor({ timeout: 15000 });
  await b.waitForTimeout(500);
  assert((await myCode(b)) === codeA, "device B didn't switch to player A");
  assert((await b.getByText(codeA, { exact: true }).count()) > 0, "device B doesn't show A's friend code");
  await shot(b, "account-3-second-device");

  // Today's Daily belongs to the account (#50): progress made on A shows on B, and once finished it's finished everywhere.
  const answer = await todaysAnswer(BASE);
  const firstWord = answer.split(/\s+/)[0];
  const guesses = (page: typeof a) => page.getByRole("list", { name: "Your guesses" });
  await a.goto(`${BASE}/daily`);
  await a.getByPlaceholder("Your guess").fill(firstWord);
  await a.getByPlaceholder("Your guess").press("Enter");
  await guesses(a).getByText(/\+\d+ words?/).waitFor({ timeout: 15000 });
  await b.goto(`${BASE}/daily`);
  await guesses(b).getByText(firstWord).waitFor({ timeout: 15000 });
  assert(await guesses(b).getByText(/\+\d+ words?/).count(), "device B doesn't show the words A found");
  await b.getByText(/4 guesses left/).waitFor();
  await shot(b, "account-3b-daily-progress-on-second-device");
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
  assert(!(await a.getByPlaceholder("Your guess").count()), "device A can play the Daily again after finishing it");
  await shot(a, "account-3c-daily-finished-on-first-device");
  // Re-sending the final guess (twice at once) counts nothing again: result, streak.
  const tokenA = await storedToken(a);
  const headersA = { "content-type": "application/json", "x-initle-token": tokenA };
  const { day } = await (await fetch(`${BASE}/api/daily`)).json();
  const resent = await Promise.all(
    [0, 1].map(async () => (await fetch(`${BASE}/api/daily/guess`, { method: "POST", headers: headersA, body: JSON.stringify({ day, guess: answer, made: 1 }) })).json()),
  );
  assert(resent.every((r) => r.done && r.solved && r.stage === 1 && r.counted === false), "re-sent final guess " + JSON.stringify(resent));
  const board = await (await fetch(`${BASE}/api/leaderboard?day=${day}`, { headers: headersA })).json();
  assert(board.me?.today?.guesses === 2 && board.me.today.solved, "the account's result changed " + JSON.stringify(board.me));
  const meA = await (await fetch(`${BASE}/api/me`, { headers: headersA })).json();
  assert(meA.streak === 1 && meA.best === 1, "the streak counted twice " + JSON.stringify(meA));
  await b.goto(`${BASE}/friends`);
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });

  // Signing out gives device B a fresh guest; A's player is untouched.
  await b.getByRole("button", { name: "Your account" }).click();
  await b.getByRole("button", { name: "Sign out" }).click();
  await b.getByRole("button", { name: "Sign in" }).waitFor({ timeout: 15000 });
  await b.getByText("Your friend code").waitFor({ timeout: 15000 });
  await b.waitForTimeout(500);
  const afterOut = await myCode(b);
  assert(afterOut && afterOut !== codeA, `device B after signing out is ${afterOut}, expected a new guest`);
  await a.reload();
  await a.getByRole("button", { name: "Your account" }).waitFor({ timeout: 15000 });
  assert((await myCode(a)) === codeA, "device A lost its player when device B signed out");
  await shot(b, "account-4-signed-out");

  // Another account plays its own Daily: B's new guest (whose browser still holds A's finished game) and an incognito window.
  const incognito = await device();
  for (const page of [b, incognito]) {
    await page.goto(`${BASE}/daily`);
    await page.getByPlaceholder("Your guess").fill("qqq zzz");
    await page.getByPlaceholder("Your guess").press("Enter");
    await page.getByText(/4 guesses left/).waitFor({ timeout: 15000 });
    assert((await guesses(page).locator("li").count()) === 1, "a new account didn't start its own Daily");
  }
  const codeI = await myCode(incognito);
  assert(codeI && codeI !== codeA && codeI !== afterOut, `the incognito window plays as ${codeI}`);

  // Deleting the account (#105): the incognito player befriends A, then A deletes itself from the account sheet.
  const headersI = { "content-type": "application/json", "x-initle-token": await storedToken(incognito) };
  const befriend = await fetch(`${BASE}/api/friends`, { method: "POST", headers: headersI, body: JSON.stringify({ code: codeA }) });
  assert(befriend.ok, "couldn't befriend A " + (befriend.ok ? "" : await befriend.text()));
  const friendCodes = async () => (await (await fetch(`${BASE}/api/friends`, { headers: headersI })).json()).players.map((p: any) => p.id);
  assert((await friendCodes()).includes(codeA), "A isn't on the incognito player's friends board");
  await a.goto(`${BASE}/`);
  await a.getByRole("button", { name: "Your account" }).first().click();
  await a.getByRole("button", { name: "Delete my account" }).click();
  const confirm = a.getByRole("alertdialog", { name: "Delete your account?" });
  await confirm.getByText("This can't be undone").waitFor();
  await confirm.getByText("your Google sign-in, on every device").waitFor();
  await shot(a, "account-6-delete-confirm");
  // "Keep it" backs out without deleting.
  await confirm.getByRole("button", { name: "Keep it" }).click();
  assert((await fetch(`${BASE}/api/players/${codeA}`)).status === 200, "backing out deleted the account");
  await a.getByRole("button", { name: "Delete my account" }).click();
  const deleted = a.waitForResponse((r) => new URL(r.url()).pathname === "/api/me" && r.request().method() === "DELETE");
  await a.getByRole("button", { name: "Delete forever" }).click();
  assert((await deleted).status() === 200, "DELETE /api/me failed");
  // The page starts again as a brand-new guest: new token, new player, nothing of A left on this device.
  await a.getByText("Guest · your scores stay on this device").waitFor({ timeout: 15000 });
  await a.waitForTimeout(800);
  const after = await a.evaluate(() => ({ token: JSON.parse(localStorage.getItem("initle:identity")!).token, keys: Object.keys(localStorage) }));
  assert(after.token !== tokenA, "the device kept its token after deleting the account");
  const codeNew = await myCode(a);
  assert(codeNew && codeNew !== codeA, `after deleting, device A plays as ${codeNew}`);
  assert(!after.keys.includes("initle:daily"), "the device kept A's Daily after deleting the account");
  await shot(a, "account-7-deleted");
  // Gone for everyone: no public profile, off the friend's board, off today's leaderboard.
  assert((await fetch(`${BASE}/api/players/${codeA}`)).status === 404, "A's profile is still there");
  assert(!(await friendCodes()).includes(codeA), "A is still on the friend's board");
  const boardAfter = await (await fetch(`${BASE}/api/leaderboard?day=${day}`, { headers: headersI })).json();
  assert(!boardAfter.top.some((r: any) => r.id === codeA), "A is still on the leaderboard");
  // The old token (device A's, and the sign-in B used) is a stranger now: it would start a new, empty player.
  const meOld = await (await fetch(`${BASE}/api/me`, { headers: headersA })).json();
  assert(meOld && meOld.id !== codeA && meOld.streak === 0, "the old token still reaches A " + JSON.stringify(meOld));
});

test("over the new-player limit, a visitor quietly plays on as a guest without a player", async ({ baseURL, newContext }) => {
  // (#44) Spend one client IP's budget (as Cloudflare's edge sets it, wrangler dev passes it through), then browse from it.
  const BASE = baseURL!;
  // The budget (300 new accounts a minute per IP) is counted in windows aligned to the wall clock's minutes: it
  // refills at :00 (miniflare's limiter, like Cloudflare's). When a minute ends between spending it and the browser's
  // first visit, that visit rightly gets a player: that was the "capped visitor" flake. Then start over on a new IP;
  // a player made within the same minute as the cap still fails the test.
  const minute = (t: number) => Math.floor(t / 60_000);
  let c!: import("@playwright/test").Page;
  const bad: string[] = [];
  for (let attempt = 1; ; attempt++) {
    const ip = `192.0.2.${Math.floor(Math.random() * 250) + 1}`;
    let cappedAt = 0;
    for (let i = 0; i < 700 && !cappedAt; i++) {
      const sent = Date.now();
      const r = await fetch(`${BASE}/api/me`, { headers: { "x-initle-token": newToken(), "cf-connecting-ip": ip } });
      if ((await r.json()) === null) cappedAt = sent;
    }
    c = await (await newContext({ ...phone, clientIp: ip })).newPage();
    c.on("console", (m) => m.type() === "error" && bad.push(m.text()));
    c.on("pageerror", (e) => bad.push(e.message));
    c.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
    const firstMe = c.waitForResponse((r) => new URL(r.url()).pathname === "/api/me" && r.request().method() === "GET").then((r) => r.json());
    await c.goto(`${BASE}/`);
    await c.getByLabel("Your name").waitFor({ timeout: 15000 });
    const me = await firstMe;
    if (me === null) break;
    const sameMinute = cappedAt && minute(cappedAt) === minute(Date.now());
    assert(!sameMinute && attempt < 3, "the capped visitor's first visit made a player");
    console.log(`the limiter's minute ended before the first visit (attempt ${attempt}): again on a new IP`);
    await c.context().close();
    bad.length = 0;
  }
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
  assert(bad.length === 0, `a capped visitor saw errors: ${bad.join(" | ")}`);
});

test("GET /api/me never answers (#72): after a few seconds every screen goes on in quiet guest mode", async ({ baseURL, newContext, shot }) => {
  const BASE = baseURL!;
  const hctx = await newContext(phone);
  await hctx.route(
    (u) => u.pathname === "/api/me",
    (route) => (route.request().method() === "GET" ? undefined : route.fallback()), // GET: left hanging
  );
  const h = await hctx.newPage();
  const crashed: string[] = [];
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
  await shot(h, "account-5-me-hangs");
  assert(crashed.length === 0, `with /api/me hanging the app crashed: ${crashed.join(" | ")}`);
});
