// Signing in, in the browser: the profile button, Continue with Google (the `google` stand-in signs everyone in as one
// Google account, unique to the test), signing in on a second device, signing out, deleting the account; and a
// visitor over the new-player limit, and one whose GET /api/me never answers, browsing on quietly as guests.
import { CONFIG, ROOM_CODE_RE } from "@initle/core";
import type { Locator, Page } from "@playwright/test";
import { apiClient, learnTodaysAnswer, newClientIp, newToken, okBody, WRONG_GUESS } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { readBudgets } from "../support/limits";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { dayStateKey } from "../../apps/web/src/features/daily/dailyGame";
import { readStored, storedFriendCode, storedToken, type StoredIdentity } from "../support/storage";

const GUEST_LINE = "Guest · sign in to play on any device";

const RESET_LINE = /^New puzzle at midnight · in (\d+ h )?\d+ m$|under a minute$/;
const guessesLeft = (n: number) => new RegExp(`${n} guesses left`);
/** After the first wrong guess of a Daily. */
const AFTER_ONE_MISS = guessesLeft(CONFIG.STAGES - 1);

// One Google stand-in port for the Worker: the sign-in tests take turns on it.
test.describe.configure({ mode: "default" });

const newDevice = async (newContext: NewContext) => (await newContext(PHONE)).newPage();
const guesses = (page: Page) => page.getByRole("list", { name: "Your guesses" });

async function guess(page: Page, text: string) {
  await page.getByPlaceholder("Your guess").fill(text);
  await page.getByPlaceholder("Your guess").press("Enter");
}

/** Continue with Google from the corner button: back on the same page, signed in. */
async function signInWithGoogle(page: Page) {
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog", { name: "Save your progress" })).toBeVisible();
  const backTo = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Continue with Google" }).click();
  // Google returns to /friends?google=ok, which toasts and only then moves on to the starting page. The starting page
  // matches before the browser has even left, so the URL is checked after the toast proves the round trip.
  await expect(page.getByText(/Signed in\. Playing as/)).toBeVisible();
  await page.waitForURL((url) => url.pathname === backTo && !url.searchParams.has("google"));
}

/** A device that has a guest player (its friend code). */
async function openAsGuest(page: Page, baseURL: string) {
  await page.goto(`${baseURL}/friends`);
  await expect(page.getByText("Your friend code")).toBeVisible();
  return (await storedFriendCode(page))!;
}

test("Home: sign-in sits under the name field, below the logo; the Daily says when it resets", async ({ baseURL, newContext, shot }) => {
  const page = await newDevice(newContext);
  await page.goto(`${baseURL}/`);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await shot(page, "account-0-home");
  const logo = page.getByRole("img", { name: "Initle" }).first();
  await waitUntilStill(logo);
  const button = (await page.getByRole("button", { name: "Sign in" }).boundingBox())!;
  const logoBox = (await logo.boundingBox())!;
  const nameField = (await page.getByRole("textbox").first().boundingBox())!;
  expect(button.y).toBeGreaterThanOrEqual(logoBox.y + logoBox.height);
  expect(button.y).toBeGreaterThanOrEqual(nameField.y + nameField.height);
  await expect(page.getByText(GUEST_LINE)).toBeVisible();
  await expect(page.getByText("How it works")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "How it works" })).toHaveCount(0);
  await expect(page.getByTestId("daily-reset")).toHaveText(RESET_LINE);
  await page.goto(`${baseURL}/daily`);
  await expect(page.getByTestId("daily-clock").locator("p").last()).toHaveText(RESET_LINE);
});

/** Waits until `element` stops moving: the logo drops in. */
async function waitUntilStill(element: Locator) {
  let lastY: number | undefined;
  await expect
    .poll(
      async () => {
        const y = (await element.boundingBox())?.y;
        const isStill = y !== undefined && y === lastY;
        lastY = y;
        return isStill;
      },
      { intervals: [200] },
    )
    .toBe(true);
}

test("Google sign-in keeps the device's player; a second device switches to it", async ({ baseURL, newContext, shot, google: _google }) => {
  const a = await newDevice(newContext);
  await a.goto(`${baseURL}/daily`);
  await expect(a.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect.poll(() => storedFriendCode(a), { message: "device A's guest player" }).toBeTruthy();
  const codeA = (await storedFriendCode(a))!;
  await shot(a, "account-1-sheet");
  await signInWithGoogle(a);
  expect(await storedFriendCode(a)).toBe(codeA);
  // The URL is /daily before the Daily replaces the Friends page; a sheet opened on the outgoing page would vanish.
  await expect(a.getByPlaceholder("Your guess")).toBeVisible();
  await a.getByRole("button", { name: "Your account" }).click();
  await expect(a.getByText(/Signed in with Google/)).toBeVisible();
  await shot(a, "account-2-signed-in");
  await a.keyboard.press("Escape");
  await a.goto(`${baseURL}/`);
  await expect(a.getByText("✓ Saved with Google")).toBeVisible();
  await shot(a, "account-2b-home-signed-in", 800);

  const b = await newDevice(newContext);
  expect(await openAsGuest(b, baseURL!)).not.toBe(codeA);
  await signInWithGoogle(b);
  await expect.poll(() => storedFriendCode(b)).toBe(codeA);
  await expect(b.getByText(codeA!, { exact: true }).first()).toBeVisible();
  await shot(b, "account-3-second-device");
});

test("a guest with friends is asked before merging into an account: Cancel stays a guest, Merge and sign in brings the friends (#172)", async ({ baseURL, newContext, shot, google: _google }) => {
  const a = await newDevice(newContext);
  const codeA = await openAsGuest(a, baseURL!);
  await signInWithGoogle(a);
  const accountName = okBody(await apiClient(baseURL!).get(`/api/players/${codeA}`), "account A").name as string;

  const b = await newDevice(newContext);
  const guestCode = await openAsGuest(b, baseURL!);
  const friend = apiClient(baseURL!, { token: newToken() });
  okBody(await friend.post("/api/friends", { code: guestCode }), "befriend B's guest");
  const friendCodes = async () => okBody(await friend.get("/api/friends"), "friends board").players.map((player: { id: string }) => player.id);

  const askToMerge = async () => {
    await b.getByRole("button", { name: "Sign in" }).click();
    await expect(b.getByText("Your friends from this device move into your account.")).toBeVisible();
    await b.getByRole("button", { name: "Continue with Google" }).click();
    const dialog = b.getByRole("dialog", { name: "Merge this device?" });
    await expect(dialog.getByText(accountName, { exact: true })).toBeVisible();
    await expect(dialog.getByText(/1 friend moves into .*guest games and streak are discarded/)).toBeVisible();
    return dialog;
  };

  await (await askToMerge()).getByRole("button", { name: "Cancel" }).click();
  await expect(b.getByRole("dialog", { name: "Merge this device?" })).toHaveCount(0);
  await expect(b.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(await storedFriendCode(b)).toBe(guestCode);
  expect(await friendCodes()).toContain(guestCode);
  expect(await friendCodes()).not.toContain(codeA);

  const dialog = await askToMerge();
  await shot(b, "account-2c-merge-confirm");
  await dialog.getByRole("button", { name: "Merge and sign in" }).click();
  await expect(b.getByText(/Signed in\. Playing as/)).toBeVisible();
  await expect.poll(() => storedFriendCode(b)).toBe(codeA);
  expect(await friendCodes()).toContain(codeA);
  expect(await friendCodes()).not.toContain(guestCode);
});

test("the account's Daily: progress on one device shows on the other, finished is finished everywhere, counted once", async ({ baseURL, newContext, shot, google: _google }) => {
  const [a, b] = [await newDevice(newContext), await newDevice(newContext)];
  for (const page of [a, b]) {
    await openAsGuest(page, baseURL!);
    await signInWithGoogle(page);
  }
  const { day, answer } = await learnTodaysAnswer(baseURL!);
  const firstWord = answer.split(/\s+/)[0];
  await a.goto(`${baseURL}/daily`);
  await guess(a, firstWord);
  await expect(guesses(a).getByText(/\+\d+ words?/)).toBeVisible();
  await b.goto(`${baseURL}/daily`);
  await expect(guesses(b).getByText(firstWord)).toBeVisible();
  await expect(guesses(b).getByText(/\+\d+ words?/)).toBeVisible();
  await expect(b.getByText(AFTER_ONE_MISS)).toBeVisible();
  await shot(b, "account-3b-daily-progress-on-second-device");

  // B finishes. A's page still shows the game in progress: its next guess gets the finished game, not a new guess.
  await guess(b, answer);
  await expect(b.getByText("Solved in 2!")).toBeVisible();
  await guess(a, WRONG_GUESS);
  await expect(a.getByText("Solved in 2!")).toBeVisible();
  await a.reload();
  await expect(a.getByText("Solved in 2!")).toBeVisible();
  await expect(a.getByText(answer, { exact: true }).first()).toBeVisible();
  await expect(a.getByPlaceholder("Your guess")).toHaveCount(0);
  await shot(a, "account-3c-daily-finished-on-first-device");

  // Re-sending the final guess, twice at once, counts nothing again: result, streak.
  const account = apiClient(baseURL!, { token: await storedToken(a) });
  const resent = await Promise.all([0, 1].map(async () => okBody(await account.post("/api/daily/guess", { day, guess: answer, made: 1 }), "re-sent final guess")));
  for (const result of resent) expect(result).toMatchObject({ done: true, solved: true, stage: 1, counted: false });
  expect(okBody(await account.get(`/api/leaderboard?day=${day}`), "leaderboard").me.today).toMatchObject({ guesses: 2, solved: true });
  expect(okBody(await account.get("/api/me"), "profile")).toMatchObject({ streak: 1, best: 1 });
});

test("signing out gives the device a fresh guest with its own Daily; the other device keeps the player", async ({ baseURL, newContext, shot, google: _google }) => {
  const [a, b] = [await newDevice(newContext), await newDevice(newContext)];
  const codeA = await openAsGuest(a, baseURL!);
  await signInWithGoogle(a);
  await openAsGuest(b, baseURL!);
  await signInWithGoogle(b);
  await b.goto(`${baseURL}/friends`);
  await b.getByRole("button", { name: "Your account" }).click();
  await b.getByRole("button", { name: "Sign out" }).click();
  await expect(b.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(b.getByText("Your friend code")).toBeVisible();
  await expect.poll(() => storedFriendCode(b), { message: "device B's new guest" }).not.toBe(codeA);
  const guestB = await storedFriendCode(b);
  expect(guestB).toBeTruthy();
  await a.reload();
  await expect(a.getByRole("button", { name: "Your account" })).toBeVisible();
  expect(await storedFriendCode(a)).toBe(codeA);
  await shot(b, "account-4-signed-out");

  // B's new guest and an incognito window each play a Daily of their own.
  const incognito = await newDevice(newContext);
  for (const page of [b, incognito]) {
    await page.goto(`${baseURL}/daily`);
    await guess(page, WRONG_GUESS);
    await expect(page.getByText(AFTER_ONE_MISS)).toBeVisible();
    await expect(guesses(page).locator("li")).toHaveCount(1);
  }
  const codeIncognito = await storedFriendCode(incognito);
  expect([codeA, guestB]).not.toContain(codeIncognito);
});

test("deleting the account: confirmed, gone for everyone, and the device starts over as a new guest", async ({ baseURL, newContext, shot, google: _google }) => {
  const a = await newDevice(newContext);
  const codeA = await openAsGuest(a, baseURL!);
  await signInWithGoogle(a);
  const tokenA = await storedToken(a);
  await a.goto(`${baseURL}/daily`);
  await guess(a, WRONG_GUESS);
  await expect(a.getByText(AFTER_ONE_MISS)).toBeVisible();
  const day = okBody(await apiClient(baseURL!).get("/api/daily"), "today's Daily").day as number;
  expect(await readStored(a, dayStateKey(day))).not.toBeNull();
  const friend = apiClient(baseURL!, { token: newToken() });
  okBody(await friend.post("/api/friends", { code: codeA }), "befriend A");
  const friendCodes = async () => okBody(await friend.get("/api/friends"), "friends board").players.map((player: { id: string }) => player.id);
  expect(await friendCodes()).toContain(codeA);

  await a.goto(`${baseURL}/`);
  await a.getByRole("button", { name: "Your account" }).first().click();
  await a.getByRole("button", { name: "Delete my account" }).click();
  const confirm = a.getByRole("alertdialog", { name: "Delete your account?" });
  await expect(confirm.getByText("This can't be undone")).toBeVisible();
  await expect(confirm.getByText("your Google sign-in, on every device")).toBeVisible();
  await shot(a, "account-6-delete-confirm");
  await confirm.getByRole("button", { name: "Keep it" }).click();
  expect((await apiClient(baseURL!).get(`/api/players/${codeA}`)).status).toBe(200);

  await a.getByRole("button", { name: "Delete my account" }).click();
  const deleted = a.waitForResponse((res) => new URL(res.url()).pathname === "/api/me" && res.request().method() === "DELETE");
  await a.getByRole("button", { name: "Delete forever" }).click();
  expect((await deleted).status()).toBe(200);
  // The page starts again as a brand-new guest: new token, new player, nothing of A left on this device.
  await expect(a.getByText(GUEST_LINE)).toBeVisible();
  await expect.poll(() => storedFriendCode(a), { message: "the device's new guest" }).not.toBe(codeA);
  expect((await readStored<StoredIdentity>(a, IDENTITY_KEY))!.token).not.toBe(tokenA);
  expect(await readStored(a, dayStateKey(day))).toBeNull();
  await shot(a, "account-7-deleted", 800);

  // Gone for everyone: no public profile, off the friend's board, off today's leaderboard.
  expect((await apiClient(baseURL!).get(`/api/players/${codeA}`)).status).toBe(404);
  expect(await friendCodes()).not.toContain(codeA);
  const board = okBody(await friend.get("/api/leaderboard"), "leaderboard");
  expect(board.top.map((row: { id: string }) => row.id)).not.toContain(codeA);
  // The old token is a stranger now: it would start a new, empty player.
  const old = okBody(await apiClient(baseURL!, { token: tokenA }).get("/api/me"), "the old token");
  expect(old.id).not.toBe(codeA);
  expect(old.streak).toBe(0);
});

test("over the new-player limit, a visitor quietly plays on as a guest without a player", async ({ baseURL, newContext }) => {
  const { page, problems } = await visitFromCappedIp(newContext, baseURL!);
  await page.getByLabel("Your name").fill("Capped");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.goto(`${baseURL}/daily`);
  const guessReply = page.waitForResponse((res) => res.url().endsWith("/api/daily/guess"));
  await page.getByRole("textbox").first().fill(WRONG_GUESS);
  await page.keyboard.press("Enter");
  await guessReply;
  await page.goto(`${baseURL}/play`);
  await expect(page.getByRole("button", { name: "Create a room" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(problems, "what the capped visitor saw").toEqual([]);
});

/**
 * Spends one client IP's new-player budget, then opens the app from it: its first GET /api/me must answer null.
 * The limiter counts in windows aligned to the wall clock's minutes, so when a minute ends between spending the budget
 * and the first visit, the visit rightly gets a player: then start over on a new IP. A player made within the same
 * minute as the cap still fails the test.
 */
async function visitFromCappedIp(newContext: NewContext, baseURL: string) {
  const budget = readBudgets().IP_LIMITER;
  const minute = (at: number) => Math.floor(at / 60_000);
  for (let attempt = 1; ; attempt++) {
    const ip = newClientIp();
    const cappedAt = await spendNewPlayerBudget(baseURL, ip, budget);
    const page = await (await newContext({ ...PHONE, clientIp: ip })).newPage();
    const problems = collectProblems(page);
    const firstMe = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/me" && res.request().method() === "GET");
    await page.goto(`${baseURL}/`);
    await expect(page.getByLabel("Your name")).toBeVisible();
    if ((await (await firstMe).json()) === null) return { page, problems };
    expect(minute(cappedAt), "the capped visitor's first visit made a player").not.toBe(minute(Date.now()));
    expect(attempt, "the limiter's minute ended before the first visit, every time").toBeLessThan(3);
    await page.context().close();
  }
}

/** Makes players from `ip` until it is capped: when the cap was reached. */
async function spendNewPlayerBudget(baseURL: string, ip: string, budget: number) {
  for (let made = 0; made <= 2 * budget; made++) {
    const sent = Date.now();
    if ((await apiClient(baseURL, { token: newToken(), ip }).get("/api/me")).body === null) return sent;
  }
  throw new Error(`${ip} was never capped`);
}

/** Uncaught errors, console errors and failed API calls of `page`, as they happen. */
function collectProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (res) => res.url().includes("/api/") && res.status() >= 400 && problems.push(`${res.status()} ${res.url()}`));
  return problems;
}

test("GET /api/me never answers: after a few seconds every screen goes on in quiet guest mode", async ({ baseURL, newContext, shot }) => {
  const context = await newContext(PHONE);
  // GET left hanging: never fulfilled, continued or aborted.
  await context.route(
    (url) => url.pathname === "/api/me",
    (route) => (route.request().method() === "GET" ? undefined : route.fallback()),
  );
  const page = await context.newPage();
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await page.goto(`${baseURL}/friends`);
  await expect(page.getByText("Can't reach the server right now")).toBeVisible({ timeout: 10_000 });
  await page.goto(`${baseURL}/daily`);
  await guess(page, WRONG_GUESS);
  await expect(page.getByText(AFTER_ONE_MISS)).toBeVisible();
  await page.goto(`${baseURL}/`);
  await page.getByLabel("Your name").fill("Slow");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL((url) => ROOM_CODE_RE.test(url.pathname.replace("/r/", "")));
  await expect(page.getByText("Invite friends")).toBeVisible();
  await shot(page, "account-5-me-hangs");
  expect(crashes).toEqual([]);
});
