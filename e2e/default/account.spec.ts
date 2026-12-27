// Signing in, in the browser: the profile button, Continue with Google (the `google` stand-in signs everyone in as one
// Google account, unique to the test), signing in on a second device, the Google photo as the avatar, signing out,
// deleting the account; and a visitor over the new-player limit, and one whose GET /api/me never answers, browsing on
// quietly as guests.
import { ROOM_CODE_RE } from "@initle/core";
import type { Locator, Page } from "@playwright/test";
import { apiClient, newClientIp, newToken, okBody } from "../support/api";
import { PHONE, TV } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { readBudgets } from "../support/limits";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { LAST_ROOM_KEY } from "../../apps/web/src/features/room/lastRoom";
import { readStored, storedFriendCode, storedMe, storedToken, type StoredIdentity } from "../support/storage";
import { googleProfileOf } from "../support/stubs/google";

const GUEST_LINE = "Guest · sign in to play on any device";

const RESET_LINE = /^New initials at midnight · in (\d+ h )?\d+ m$|under a minute$/;

// One Google stand-in port for the Worker: the sign-in tests take turns on it.
test.describe.configure({ mode: "default" });

const newDevice = async (newContext: NewContext) => (await newContext(PHONE)).newPage();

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

const isRoomUrl = (url: URL) => ROOM_CODE_RE.test(url.pathname.replace("/r/", ""));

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
  const codeA = await openAsGuest(a, baseURL!);
  await shot(a, "account-1-sheet");
  await signInWithGoogle(a);
  expect(await storedFriendCode(a)).toBe(codeA);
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

test("a signed-in player's avatar is their Google photo, to a friend and in a room too; Use my Google photo off brings their emoji back (#201)", async ({ baseURL, newContext, shot, google }) => {
  const photo = googleProfileOf(google.user).picture;
  const ada = await newDevice(newContext);
  const adaCode = await openAsGuest(ada, baseURL!);
  const { name, avatar } = (await storedMe(ada))!;
  const friend = await newDevice(newContext);
  await openAsGuest(friend, baseURL!);
  await friend.getByLabel("Friend code").fill(adaCode);
  await friend.getByRole("button", { name: "Add", exact: true }).click();
  // The friends list's row: Today with friends lists her too.
  const adaOnFriendsList = friend.getByRole("listitem").filter({ has: friend.getByRole("button", { name: `Remove ${name}` }) });
  await expect(adaOnFriendsList).toContainText(avatar.emoji);

  await signInWithGoogle(ada);
  await expectPhoto(ada.getByRole("button", { name: "Your account" }), photo);
  await friend.reload();
  await expectPhoto(adaOnFriendsList, photo);
  await expect(adaOnFriendsList).not.toContainText(avatar.emoji);
  await shot(friend, "avatar-1-friend-sees-photo");

  // In a room, the seat of a signed-in player shows the photo to everyone: here a TV that has no player at all.
  await ada.goto(`${baseURL}/`);
  await ada.getByRole("button", { name: "Create a room" }).click();
  await ada.waitForURL(isRoomUrl);
  await expectPhoto(ada.getByRole("img", { name }), photo);
  await shot(ada, "avatar-2-lobby", 800);
  const tv = await (await newContext(TV)).newPage();
  await tv.goto(`${baseURL}/stage/${new URL(ada.url()).pathname.replace("/r/", "")}`);
  await expectPhoto(tv.getByRole("img", { name }), photo);
  await shot(tv, "avatar-3-stage", 800);

  await ada.goto(`${baseURL}/friends`);
  await ada.getByRole("button", { name: "Your account" }).click();
  const sheet = ada.getByRole("dialog", { name: "Your account" });
  await expectPhoto(sheet, photo);
  await shot(ada, "avatar-4-sheet-photo", 800);
  await sheet.getByRole("switch", { name: "Use my Google photo" }).click();
  await expect(sheet.getByRole("switch", { name: "Use my Google photo", checked: false })).toBeVisible();
  await expect(sheet.locator("img")).toHaveCount(0);
  await expect(sheet).toContainText(avatar.emoji);
  await shot(ada, "avatar-5-sheet-emoji", 800);
  await friend.reload();
  await expect(adaOnFriendsList).toContainText(avatar.emoji);
  await expect(adaOnFriendsList.locator("img")).toHaveCount(0);
});

/** `photo` is on screen inside `within`, loaded: the Content-Security-Policy let it through. */
async function expectPhoto(within: Locator, photo: string) {
  const image = within.locator(`img[src="${photo}"]`);
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth), { message: `${photo} loaded` }).toBeGreaterThan(0);
}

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

test("signing out gives the device a fresh guest; the other device keeps the player", async ({ baseURL, newContext, shot, google: _google }) => {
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

  // An incognito window is a guest of its own.
  const incognito = await newDevice(newContext);
  expect([codeA, guestB]).not.toContain(await openAsGuest(incognito, baseURL!));
});

test("deleting the account: confirmed, gone for everyone, and the device starts over as a new guest", async ({ baseURL, newContext, shot, google: _google }) => {
  const a = await newDevice(newContext);
  const codeA = await openAsGuest(a, baseURL!);
  await signInWithGoogle(a);
  const tokenA = await storedToken(a);
  // Something this device keeps besides the player: the room it was last in.
  await a.goto(`${baseURL}/`);
  await a.getByRole("button", { name: "Create a room" }).click();
  await a.waitForURL(isRoomUrl);
  await expect(a.getByText("Invite friends")).toBeVisible();
  expect(await readStored(a, LAST_ROOM_KEY)).not.toBeNull();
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
  expect(await readStored(a, LAST_ROOM_KEY)).toBeNull();
  await shot(a, "account-7-deleted", 800);

  // Gone for everyone: no public profile, off the friend's board.
  expect((await apiClient(baseURL!).get(`/api/players/${codeA}`)).status).toBe(404);
  expect(await friendCodes()).not.toContain(codeA);
  // The old token is a stranger now: it would start a new, empty player.
  const old = okBody(await apiClient(baseURL!, { token: tokenA }).get("/api/me"), "the old token");
  expect(old.id).not.toBe(codeA);
  expect(old.streak).toBe(0);
});

test("over the new-player limit, a visitor quietly plays on as a guest without a player", async ({ baseURL, newContext }) => {
  const { page, problems } = await visitFromCappedIp(newContext, baseURL!);
  await page.getByLabel("Your name").fill("Capped");
  await page.getByRole("button", { name: "Save", exact: true }).click();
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
  await page.goto(`${baseURL}/`);
  await page.getByLabel("Your name").fill("Slow");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(isRoomUrl);
  await expect(page.getByText("Invite friends")).toBeVisible();
  await shot(page, "account-5-me-hangs");
  expect(crashes).toEqual([]);
});
