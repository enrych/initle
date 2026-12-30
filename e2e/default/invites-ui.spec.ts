// Invites in the browser.
//
// - Push, with the push stand-in as the browser's push service: turning invite notifications on and off from the
//   account sheet saves and removes this browser's push subscription, the page mirrors the player token into IndexedDB
//   for the service worker, and a friend's invite reaches the stand-in as a real encrypted push and, handed to the
//   service worker, shows up in the open page. A subscription the browser rotates while the app is closed is saved
//   by the service worker for the same player, in place of the old one.
// - Play with friends: Ada picks Bo on /play and starts a room, the lobby shows Bo invited, Bo plays the invite from
//   Home's Invites strip and lands in the room, Ada's lobby lists Bo. Guests get no picker. An invite to a room that
//   has ended says so and never makes a room.
// - Race: in that lobby Ada switches to Race · 1 min (TEST_TIME_SCALE runs that clock faster) and starts; both see
//   the same first board, Ada skips and reads the answer, Bo solves with it, time runs out, results rank Bo first (the
//   TV stage shows the live scoreboard), and Play again returns to the lobby. Then a Classic game for the mid-game invite.
// - The ask screen's wording and when it asks again, "Turn on" in the in-app invite pop-up, the unblock steps when the
//   browser blocks notifications, and the lobby's "Notified ✓" / "Won't get a buzz" per invite.
// - On an iPhone outside the Home Screen, install steps show only when the Worker has a VAPID key.
import { DAY_MS, FRIEND_CODE_RE, INVITE_TTL_MS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, ROOM_CODE_RE, SECOND_MS } from "@initle/core";
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { apiClient, createPlayer, newToken, okBody, type ApiClient, type ApiPlayer } from "../support/api";
import { queryDatabase } from "../support/database";
import { IPHONE_SAFARI_UA, PHONE } from "../support/devices";
import { expect, test, type NewContext } from "../support/fixtures";
import { openPushProfile, subscribedServerKey, useStandInPushService } from "../support/push-browser";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { ME_KEY } from "../../apps/web/src/shared/player/player";
import { ASK_GAP_MS, ASK_MAX, ASKED_KEY } from "../../apps/web/src/features/notifications/push-ask";
import { readStored, storedFriendCode, storedToken } from "../support/storage";
import type { PushStub } from "../support/stubs/push";
import { newSubscription, openPush, type PushPayload, type Subscription } from "../support/webpush-receiver";
import { TIME_SCALE } from "../support/workers";

const RACE_MS = 60_000;
const SCREENSHOT_SETTLE_MS = 600;
const INVITE_TTL_SECONDS = INVITE_TTL_MS / SECOND_MS;
/** Notifications granted, as on a phone where the player allowed them: otherwise a new context says "denied". */
const PHONE_WITH_NOTIFICATIONS = { ...PHONE, permissions: ["notifications"] };

type AskRecord = { count: number; lastAt: number };

const isAccept = (url: string) => /\/api\/invites\/[0-9a-f]+\/accept$/.test(url);
const inRoom = (code: string) => new RegExp(`/r/${code}$`);
const isRoomUrl = (url: URL) => ROOM_CODE_RE.test(url.pathname.replace("/r/", ""));

/** The Worker's VAPID public key, which it must have. */
async function expectPushKey(baseURL: string): Promise<string> {
  const { key } = okBody(await apiClient(baseURL).get("/api/push/key"), "the push key");
  expect(key).toEqual(expect.any(String));
  return key;
}

const notificationsSwitch = (page: Page, checked: boolean) => page.getByRole("dialog").getByRole("switch", { name: "Notifications", exact: true, checked });

test("push: subscribe at the push stand-in, reload, an invite delivered and shown in the page, streak reminders, unsubscribe", async ({ baseURL, playwright, channel, push }) => {
  const vapidKey = await expectPushKey(baseURL!);
  const subscription = await newSubscription(`${push.url}/browser`);
  const { context, page, close } = await openPushProfile(playwright.chromium, baseURL!, channel);
  try {
    await useStandInPushService(context, subscription);
    await page.reload();
    await expectTokenMirroredToIndexedDb(page);
    expect(await turnNotificationsOn(page)).toBe(subscription.endpoint);
    expect(await subscribedServerKey(page), "the browser subscribed with the Worker's key").toBe(vapidKey);
    await expectStillOnAfterReload(page);
    await turnStreakRemindersOff(page);
    const invite = await expectInviteDelivered(baseURL!, page, push, subscription, vapidKey);
    await expectPushPassedToPage(context, page, baseURL!, invite);
    await turnNotificationsOff(page, subscription.endpoint);
  } finally {
    await close();
  }
});

/** The service worker reads the token from IndexedDB to decline from a notification. */
async function expectTokenMirroredToIndexedDb(page: Page) {
  const mirrored = await page.evaluate(
    () =>
      new Promise<string | undefined>((resolve) => {
        const open = indexedDB.open("initle", 1);
        open.onsuccess = () => {
          const get = open.result.transaction("kv").objectStore("kv").get("token");
          get.onsuccess = () => resolve(get.result);
        };
        open.onerror = () => resolve(undefined);
      }),
  );
  expect(mirrored).toBe(await storedToken(page));
}

/** From the account sheet: the browser subscribes and the subscription is saved. Its endpoint. */
async function turnNotificationsOn(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(notificationsSwitch(page, false)).toBeVisible();
  const saved = page.waitForResponse((res) => res.url().endsWith("/api/push") && res.request().method() === "POST");
  await notificationsSwitch(page, false).click();
  const res = await saved;
  expect(res.status(), await res.text()).toBe(200);
  await expect(notificationsSwitch(page, true)).toBeVisible();
  return JSON.parse(res.request().postData()!).endpoint;
}

/** Still on after a reload, without saving again (same player, same endpoint). */
async function expectStillOnAfterReload(page: Page) {
  let saves = 0;
  page.on("request", (req) => req.url().endsWith("/api/push") && req.method() === "POST" && saves++);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(notificationsSwitch(page, true)).toBeVisible();
  expect(saves).toBe(0);
}

/** With notifications on, the streak reminder can be turned off for the player, and the server keeps it off. */
async function turnStreakRemindersOff(page: Page) {
  const reminders = page.getByRole("dialog").getByRole("switch", { name: "Streak reminders" });
  await expect(reminders).toHaveAttribute("aria-checked", "true");
  const saved = page.waitForResponse((res) => res.url().endsWith("/api/me") && res.request().method() === "POST");
  await reminders.click();
  expect(JSON.parse((await saved).request().postData()!).reminders).toBe(false);
  await expect(reminders).toHaveAttribute("aria-checked", "false");
  const me = okBody(await apiClient(new URL(page.url()).origin, { token: await storedToken(page) }).get("/api/me"), "the profile");
  expect(me.reminders).toBe(false);
  await page.keyboard.press("Escape");
}

/** A friend invites the page's player: the Worker's push reaches the stand-in at this browser's endpoint, signed with its
 * VAPID key and decrypted with the subscription's keys. The invite it carries. */
async function expectInviteDelivered(baseURL: string, page: Page, push: PushStub, subscription: Subscription, vapidKey: string): Promise<PushPayload> {
  const playerId = (await storedFriendCode(page))!;
  const ada = await createPlayer(baseURL, "Ada");
  okBody(await ada.api.post("/api/friends", { code: playerId }), "Ada adds the player");
  const room = okBody(await ada.api.post("/api/rooms", { invite: [playerId] }), "Ada invites the player");
  const hit = await push.nextPush(new URL(subscription.endpoint).pathname, 0);
  const invite = await openPush(hit, subscription, { pushService: push.url, vapidKey, ttl: INVITE_TTL_SECONDS });
  expect(invite).toMatchObject({ kind: "invite", room: room.code, title: "Ada invited you to play Initle" });
  return invite;
}

/** A push reaching the service worker is passed on to the visible page, which shows its own invite pop-up. */
async function expectPushPassedToPage(context: import("@playwright/test").BrowserContext, page: Page, baseURL: string, message: PushPayload) {
  const cdp = await context.newCDPSession(page);
  const registrationId = new Promise<string>((resolve) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const registration = registrations.find((r) => r.scopeURL.startsWith(baseURL));
      if (registration) resolve(registration.registrationId);
    });
  });
  await cdp.send("ServiceWorker.enable");
  const passed = page.evaluate(
    () => new Promise<{ inviteId?: string }>((resolve) => navigator.serviceWorker.addEventListener("message", (e) => e.data?.type === "push" && resolve(e.data.msg))),
  );
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(baseURL).origin, registrationId: await registrationId, data: JSON.stringify(message) });
  expect((await passed).inviteId).toBe(message.inviteId);
  await expect(page.getByRole("dialog").getByText(message.title)).toBeVisible();
  await page.keyboard.press("Escape");
}

/** Off: the subscription is removed on the server and in the browser. */
async function turnNotificationsOff(page: Page, endpoint: string) {
  const removed = page.waitForResponse((res) => res.url().endsWith("/api/push") && res.request().method() === "DELETE");
  await page.getByRole("button", { name: "Sign in" }).click();
  await notificationsSwitch(page, true).click();
  const res = await removed;
  expect(res.status()).toBe(200);
  expect(JSON.parse(res.request().postData()!).endpoint).toBe(endpoint);
  await expect(notificationsSwitch(page, false)).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()))).toBeNull();
}

test("push: a subscription the browser rotates is saved by the service worker for the same player, the old one removed", async ({ baseURL, playwright, channel, push }) => {
  const { context, page, close } = await openPushProfile(playwright.chromium, baseURL!, channel);
  try {
    const api = apiClient(baseURL!, { token: await storedToken(page) });
    const old = await saveNewSubscription(api, `${push.url}/old`);
    const rotated = await newSubscription(`${push.url}/rotated`);
    await rotateSubscription(await serviceWorker(context), old, rotated);
    expect(await savedEndpoints(api)).toEqual([rotated.endpoint]);
  } finally {
    await close();
  }
});

test("push: a rotation without a new subscription re-subscribes with the Worker's key, then saves it", async ({ baseURL, playwright, channel, push }) => {
  const vapidKey = await expectPushKey(baseURL!);
  const { context, page, close } = await openPushProfile(playwright.chromium, baseURL!, channel);
  try {
    const api = apiClient(baseURL!, { token: await storedToken(page) });
    const old = await saveNewSubscription(api, `${push.url}/old`);
    const rotated = await newSubscription(`${push.url}/rotated`);
    const worker = await serviceWorker(context);
    await useStandInPushServiceInWorker(worker, rotated);
    await rotateSubscription(worker, old, null);
    expect(await workerSubscribedServerKey(worker), "re-subscribed with the Worker's key").toBe(vapidKey);
    expect(await savedEndpoints(api)).toEqual([rotated.endpoint]);
  } finally {
    await close();
  }
});

/** A new subscription at `endpoint`, saved for `api`'s player as the page would. */
async function saveNewSubscription(api: ApiClient, endpoint: string): Promise<Subscription> {
  const subscription = await newSubscription(endpoint);
  okBody(await api.post("/api/push", { endpoint: subscription.endpoint, keys: subscription.keys }), "the subscription saved");
  return subscription;
}

const serviceWorker = async (context: BrowserContext): Promise<Worker> => context.serviceWorkers()[0] ?? context.waitForEvent("serviceworker");

/**
 * What the service worker does on `pushsubscriptionchange`, with the browser's old subscription and its new one (null:
 * the browser made none). Run directly: a synthetic event can't wait for the work it starts.
 */
async function rotateSubscription(worker: Worker, old: Subscription, rotated: Subscription | null) {
  await worker.evaluate(
    ([oldEndpoint, rotatedJson]) => {
      const asBrowserSubscription = (json: PushSubscriptionJSON) => ({ endpoint: json.endpoint, options: {}, toJSON: () => json });
      // A classic service worker script's functions are globals.
      const save = (self as unknown as { saveRotatedSubscription: (old: unknown, rotated: unknown) => Promise<void> }).saveRotatedSubscription;
      return save({ endpoint: oldEndpoint, options: {} }, rotatedJson && asBrowserSubscription(rotatedJson));
    },
    [old.endpoint, rotated && { endpoint: rotated.endpoint, expirationTime: null, keys: rotated.keys }] as const,
  );
}

/** From now on the service worker's PushManager hands out `subscription`, and keeps the server key it subscribes with. */
async function useStandInPushServiceInWorker(worker: Worker, subscription: Subscription) {
  const json = { endpoint: subscription.endpoint, expirationTime: null, keys: subscription.keys };
  await worker.evaluate((standIn) => {
    PushManager.prototype.subscribe = async (options?: PushSubscriptionOptionsInit) => {
      (self as unknown as StandInScope).subscribedWith = Array.from(new Uint8Array(options!.applicationServerKey as ArrayBuffer));
      return { endpoint: standIn.endpoint, options, toJSON: () => standIn } as unknown as PushSubscription;
    };
  }, json);
}

type StandInScope = { subscribedWith?: number[] };

/** The server key (base64url) the service worker subscribed with at the stand-in; null when it hasn't. */
async function workerSubscribedServerKey(worker: Worker): Promise<string | null> {
  const key = await worker.evaluate(() => (self as unknown as StandInScope).subscribedWith ?? null);
  return key && Buffer.from(key).toString("base64url");
}

/** The push endpoints the server has for `api`'s player. */
async function savedEndpoints(api: ApiClient): Promise<string[]> {
  const me = okBody(await api.get("/api/me"), "the profile");
  const rows = await queryDatabase("default", "SELECT s.endpoint FROM push_subscriptions s JOIN players p ON p.id = s.player_id WHERE p.friend_code = ?", [me.id]);
  return rows.map((row) => String(row.endpoint));
}

/** A saved player on an iPhone, outside the Home Screen, opening Play with friends. */
async function openPlayOnIphone(newContext: NewContext, baseURL: string) {
  const page = await (await newContext({ ...PHONE, userAgent: IPHONE_SAFARI_UA })).newPage();
  await page.goto(baseURL);
  await page.getByLabel("Your name").fill("Ivy");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  return page;
}

const homeScreenSteps = (page: Page) => page.getByText("Add Initle to your Home Screen to get invites");

test("iPhone outside the Home Screen: install steps with a VAPID key", async ({ baseURL, newContext }) => {
  await expectPushKey(baseURL!);
  const page = await openPlayOnIphone(newContext, baseURL!);
  await page.goto(`${baseURL}/play`);
  await expect(homeScreenSteps(page)).toBeVisible();
});

test("iPhone outside the Home Screen without a VAPID key: no steps, no row, no ask record", async ({ baseURL, newContext }) => {
  const page = await openPlayOnIphone(newContext, baseURL!);
  // As production before VAPID.
  await page.route("**/api/push/key", (route) => route.fulfill({ json: { key: null } }));
  const keyAsked = page.waitForResponse((res) => res.url().endsWith("/api/push/key"));
  await page.goto(`${baseURL}/play`);
  await keyAsked;
  await page.waitForLoadState("networkidle");
  await expect(homeScreenSteps(page)).toHaveCount(0);
  expect(await readStored(page, ASKED_KEY)).toBeNull();
  await page.goto(`${baseURL}/daily`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("dialog").getByText("Notifications", { exact: true })).toHaveCount(0);
});

/** A phone signed in as `player`; `blocked` makes the browser report notifications as denied. */
async function openPhoneAs(newContext: NewContext, player: ApiPlayer, { blocked }: { blocked: boolean }, errors: string[]) {
  const context = await newContext(blocked ? PHONE : PHONE_WITH_NOTIFICATIONS);
  await context.addInitScript(
    ([keys, identity, me, isBlocked]) => {
      if (!localStorage.getItem(keys.identity)) {
        localStorage.setItem(keys.identity, JSON.stringify(identity));
        localStorage.setItem(keys.me, JSON.stringify(me));
      }
      if (isBlocked) Object.defineProperty(Notification, "permission", { get: () => "denied" });
    },
    [{ identity: IDENTITY_KEY, me: ME_KEY }, { token: player.token, name: player.name, avatar: player.me.avatar }, player.me, blocked] as const,
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return page;
}

/** Opens /play with the stored ask record set to `record` (null: never asked). Whether the ask screen shows. */
async function askScreenShows(page: Page, baseURL: string, record: AskRecord | true | null) {
  await page.goto(`${baseURL}/daily`);
  await page.evaluate(([key, value]) => (value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value))), [ASKED_KEY, record] as const);
  await page.goto(`${baseURL}/play`);
  await expect(page.getByText("Anyone else")).toBeVisible();
  // The push key arrives, then the screen opens if it is going to: a screen that hasn't within 4 s won't.
  return page
    .getByRole("dialog", { name: "Never miss a challenge" })
    .waitFor({ timeout: 4_000 })
    .then(
      () => true,
      () => false,
    );
}

const askRecord = (page: Page) => readStored<AskRecord>(page, ASKED_KEY);

/** An invite pushed while the app is open, as the service worker hands it over. */
const showInvitePopup = (page: Page) =>
  page.evaluate(() => {
    const msg = { kind: "invite", room: "BCDF", inviteId: "0123456789abcdef0123", title: "Bo invited you to play Initle", body: "Classic · 8 rounds" };
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "push", msg } }));
  });

test("the ask screen: first time, then at most twice more, each a week or more after the last", async ({ baseURL, newContext, shot }) => {
  await expectPushKey(baseURL!);
  const errors: string[] = [];
  const page = await openPhoneAs(newContext, await createPlayer(baseURL!, "Ada"), { blocked: false }, errors);
  expect(await askScreenShows(page, baseURL!, null)).toBe(true);
  const ask = page.getByRole("dialog", { name: "Never miss a challenge" });
  await expect(
    ask.getByText(
      "Turn on notifications and friends can invite you to a game even when Initle is closed. You'll only hear from us when a friend invites you or joins your room.",
    ),
  ).toBeVisible();
  await expect(ask.getByRole("button", { name: "Turn on" })).toBeVisible();
  await shot(page, "invites-n1-ask", SCREENSHOT_SETTLE_MS);
  // The narrowest common phone: the title against the close button.
  await page.setViewportSize({ width: 360, height: 780 });
  await shot(page, "invites-n1b-ask-360", SCREENSHOT_SETTLE_MS);
  await page.setViewportSize(PHONE.viewport!);
  await ask.getByRole("button", { name: "Not now" }).click();
  expect((await askRecord(page))?.count).toBe(1);

  const now = Date.now();
  const daysAgo = (days: number) => now - days * DAY_MS;
  expect(await askScreenShows(page, baseURL!, await askRecord(page)), "right after Not now").toBe(false);
  expect(await askScreenShows(page, baseURL!, { count: 1, lastAt: daysAgo(ASK_GAP_MS / DAY_MS - 1) }), "within a week").toBe(false);
  expect(await askScreenShows(page, baseURL!, { count: 1, lastAt: daysAgo(ASK_GAP_MS / DAY_MS + 1) }), "after a week").toBe(true);
  expect((await askRecord(page))?.count).toBe(2);
  expect(await askScreenShows(page, baseURL!, { count: ASK_MAX - 1, lastAt: daysAgo(ASK_GAP_MS / DAY_MS + 1) }), "the last ask").toBe(true);
  expect(await askScreenShows(page, baseURL!, { count: ASK_MAX, lastAt: daysAgo(30) }), "past the last ask").toBe(false);
  // An older build's "asked once" counts as one ask, made now.
  expect(await askScreenShows(page, baseURL!, true), "right after migrating the old flag").toBe(false);
  const migrated = (await askRecord(page))!;
  expect(migrated.count).toBe(1);
  expect(Math.abs(migrated.lastAt - Date.now())).toBeLessThanOrEqual(60_000);
  expect(errors).toEqual([]);
});

test("the invite pop-up offers Turn on; blocked, it shows how to unblock and never asks", async ({ baseURL, newContext, shot }) => {
  await expectPushKey(baseURL!);
  const errors: string[] = [];
  const ada = await createPlayer(baseURL!, "Ada");
  const page = await openPhoneAs(newContext, ada, { blocked: false }, errors);
  await page.goto(`${baseURL}/daily`);
  await showInvitePopup(page);
  const notice = page.getByRole("dialog", { name: "Invite" });
  await expect(notice.getByText("Get these even when Initle is closed")).toBeVisible();
  await expect(notice.getByRole("button", { name: "Turn on" })).toBeVisible();
  await shot(page, "invites-n2-popup-turn-on", SCREENSHOT_SETTLE_MS);

  const blocked = await openPhoneAs(newContext, ada, { blocked: true }, errors);
  expect(await askScreenShows(blocked, baseURL!, null)).toBe(false);
  await blocked.goto(`${baseURL}/daily`);
  await blocked.getByRole("button", { name: "Sign in" }).click();
  const account = blocked.getByRole("dialog");
  await expect(account.getByText("Blocked on this browser")).toBeVisible();
  await account.getByText("How to turn on").click();
  await expect(account.getByText("Click the icon left of the address → Site settings → Notifications → Allow, then reload.")).toBeVisible();
  await shot(blocked, "invites-n4-account-blocked", SCREENSHOT_SETTLE_MS);
  await blocked.keyboard.press("Escape");
  await showInvitePopup(blocked);
  const blockedNotice = blocked.getByRole("dialog", { name: "Invite" });
  await expect(blockedNotice.getByText("How to turn on")).toBeVisible();
  await expect(blockedNotice.getByRole("button", { name: "Turn on" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the lobby says who was notified of their invite and who won't get a buzz", async ({ baseURL, newContext, shot, stubPorts }) => {
  await expectPushKey(baseURL!);
  const errors: string[] = [];
  const [ada, bo, cy] = await Promise.all(["Ada", "Bo", "Cy"].map((name) => createPlayer(baseURL!, name)));
  for (const friend of [bo, cy]) okBody(await ada.api.post("/api/friends", { code: friend.id }), `Ada adds ${friend.name}`);
  // Bo has notifications on somewhere: a localhost endpoint nobody answers, so the send fails (best effort).
  const { keys } = await newSubscription(`http://localhost:${stubPorts.deadPush}/bo`);
  okBody(await bo.api.post("/api/push", { endpoint: `http://localhost:${stubPorts.deadPush}/bo`, keys }), "Bo subscribes");

  const { code } = okBody(await ada.api.post("/api/rooms", { invite: [bo.id, cy.id] }), "a room inviting Bo and Cy");
  const page = await openPhoneAs(newContext, ada, { blocked: false }, errors);
  await page.goto(`${baseURL}/r/${code}`);
  const row = (name: string) => page.locator("#players-h + ul li").filter({ hasText: name });
  await expect(row("Bo").getByText("Notified ✓")).toBeVisible();
  await expect(row("Cy").getByText("Won't get a buzz")).toBeVisible();
  await expect(row("Cy").getByText("Notified ✓")).toHaveCount(0);
  await expect(row("Cy").getByRole("button", { name: "Share the link too" })).toBeVisible();
  await shot(page, "invites-n3-lobby-notified", SCREENSHOT_SETTLE_MS);
  expect(errors).toEqual([]);
});

test("a new visitor gets a player silently, but no friends picker and no nickname", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE_WITH_NOTIFICATIONS)).newPage();
  await page.goto(`${baseURL}/play`);
  await expect(page.getByRole("button", { name: "Create a room" })).toBeVisible();
  // Room links still ask for a nickname.
  await expect.poll(() => storedFriendCode(page), { message: "the visitor's player" }).toMatch(FRIEND_CODE_RE);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const me = (await readStored<Record<string, unknown>>(page, ME_KEY))!;
  expect(Object.keys(me).filter((key) => /account/i.test(key))).toEqual([]);
  expect((await readStored<{ name?: string }>(page, IDENTITY_KEY))?.name ?? "").toBe("");
});

test("play with friends: picker, invite, accept from Home, race, mid-game invite, ended room", async ({ baseURL, newContext, shot }) => {
  await expectPushKey(baseURL!);
  const errors: string[] = [];
  const newPhone = async (name: string) => {
    const page = await (await newContext(PHONE_WITH_NOTIFICATIONS)).newPage();
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
    return page;
  };
  const [ada, bo, cy] = [await newPhone("Ada"), await newPhone("Bo"), await newPhone("Cy")];
  const adaId = await saveName(ada, baseURL!, "Ada");
  const boId = await befriendByLink(bo, baseURL!, adaId, "Bo");
  await befriendByLink(cy, baseURL!, adaId, "Cy");

  const code = await startRoomWithBo(ada, baseURL!, boId, shot);
  await expectLobbyOffersOnlyCy(ada, shot);
  await acceptFromHome(bo, baseURL!, code, shot);
  await expect(ada.locator("#players-h + ul").getByText("Bo")).toBeVisible();
  await expect(invitedRow(ada, "Bo")).toHaveCount(0);
  await shot(ada, "invites-6-lobby-joined", SCREENSHOT_SETTLE_MS);

  await test.step("race", () => playRace(ada, bo, baseURL!, code, newContext, shot));
  await inviteMidGame(ada, cy, baseURL!, code, shot);
  await expectAcceptedInviteGoneFromHome(bo, baseURL!);
  await expectEndedRoomSaysSo(bo, baseURL!, shot);
  expect(errors).toEqual([]);
});

/** Saves the player's name from Home: their friend code. */
async function saveName(page: Page, baseURL: string, name: string) {
  await page.goto(baseURL);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  await page.goto(`${baseURL}/friends`);
  await expect(page.getByText("Your friend code")).toBeVisible();
  return (await storedFriendCode(page))!;
}

/** Opens a friend's invite link and adds them: the new friend's own friend code. */
async function befriendByLink(page: Page, baseURL: string, friendCode: string, name: string) {
  await page.goto(`${baseURL}/f/${friendCode}`);
  await expect(page.getByText("wants to be friends")).toBeVisible();
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: /Add friend/ }).click();
  await page.waitForURL(/\/daily/);
  return (await storedFriendCode(page))!;
}

const invitedRow = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name }).filter({ hasText: "Invited" });

/** Ada's friends list shows Bo active now; its play link preselects him on /play, where Ada starts a room. */
async function startRoomWithBo(ada: Page, baseURL: string, boId: string, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  await ada.reload();
  await expect(ada.locator("li", { hasText: "Bo" }).filter({ hasText: "active now" }).first()).toBeVisible();
  await ada.getByRole("link", { name: "Play with Bo" }).click();
  await ada.waitForURL(new RegExp(`/play\\?with=${boId}$`));
  // The first visit to Play with friends explains notifications.
  await expect(ada.getByRole("dialog", { name: "Never miss a challenge" })).toBeVisible();
  await shot(ada, "invites-1-notify-prompt", SCREENSHOT_SETTLE_MS);
  await ada.getByRole("button", { name: "Not now" }).click();
  const tick = ada.getByRole("checkbox", { name: /Bo/ });
  await expect(tick).toHaveAttribute("aria-checked", "true");
  await tick.click();
  await expect(tick).toHaveAttribute("aria-checked", "false");
  await expect(ada.getByRole("button", { name: "Start room" })).toBeDisabled();
  await tick.click();
  await shot(ada, "invites-2-play", SCREENSHOT_SETTLE_MS);
  await ada.getByRole("button", { name: "Start room" }).click();
  await ada.waitForURL(isRoomUrl);
  await expect(invitedRow(ada, "Bo")).toBeVisible();
  await shot(ada, "invites-3-lobby-invited", SCREENSHOT_SETTLE_MS);
  return ada.url().split("/").pop()!;
}

/** Inviting from the lobby: Bo is already invited, so he isn't offered again; Cy is. */
async function expectLobbyOffersOnlyCy(ada: Page, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  await ada.getByRole("button", { name: "Invite friends", exact: true }).click();
  const sheet = ada.getByRole("dialog", { name: "Invite friends" });
  await expect(sheet.getByText("Share link")).toBeVisible();
  await expect(sheet.getByText("1 already here or invited.")).toBeVisible();
  await expect(sheet.getByRole("checkbox", { name: /Bo/ })).toHaveCount(0);
  await expect(sheet.getByRole("checkbox", { name: /Cy/ })).toBeVisible();
  await shot(ada, "invites-4-lobby-sheet", SCREENSHOT_SETTLE_MS);
  await sheet.getByRole("button", { name: "Close" }).click();
}

/** Bo's Home shows the invite; Play takes him into the room, and accepts only once he holds a seat. */
async function acceptFromHome(bo: Page, baseURL: string, code: string, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  await bo.goto(baseURL);
  const strip = bo.getByRole("region", { name: "Invites" });
  await expect(strip.getByText("Ada invited you")).toBeVisible();
  await shot(bo, "invites-5-home-invites", SCREENSHOT_SETTLE_MS);
  const accepted = bo.waitForResponse((res) => isAccept(res.url()));
  // A view naming Bo means he holds a seat ("me" is empty until the join succeeds).
  let seated = false;
  let acceptedBeforeSeated = false;
  bo.on("websocket", (ws) => ws.on("framereceived", (frame) => typeof frame.payload === "string" && /"me":"[^"]/.test(frame.payload) && (seated = true)));
  bo.on("request", (req) => isAccept(req.url()) && !seated && (acceptedBeforeSeated = true));
  await strip.getByRole("link", { name: "Play" }).click();
  expect((await accepted).status()).toBe(200);
  expect(acceptedBeforeSeated).toBe(false);
  await bo.waitForURL(inRoom(code));
  await expect(bo.getByText(/Waiting for Ada/)).toBeVisible();
}

/** Race · 1 min: the same first board, Ada skips and reads the answer, Bo solves with it, Bo ranks first. */
async function playRace(ada: Page, bo: Page, baseURL: string, code: string, newContext: NewContext, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Race/ }).click();
  await ada.getByRole("radiogroup", { name: "Race time" }).getByRole("radio", { name: "1 min" }).click();
  // Bo's summary shows the length the room actually took.
  const summary = bo.locator("dl");
  await expect(summary.getByText("Race", { exact: true })).toBeVisible();
  await expect(summary.getByText("1 min", { exact: true })).toBeVisible();
  await expect(ada.getByRole("heading", { name: "Rounds" })).toHaveCount(0);
  await shot(ada, "invites-9-race-lobby", SCREENSHOT_SETTLE_MS);
  await shot(bo, "invites-9-race-lobby-guest", SCREENSHOT_SETTLE_MS);

  const tv = await (await newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await tv.goto(`${baseURL}/stage/${code}`);
  await expect(tv.getByText(code).first()).toBeVisible();

  await ada.getByRole("button", { name: "Start race" }).click();
  const guess = (page: Page) => page.getByRole("textbox", { name: "Your guess" });
  for (const page of [ada, bo]) await expect(guess(page)).toBeVisible();
  const board = (page: Page) => page.getByRole("img").first().getAttribute("aria-label");
  const firstBoard = await board(ada);
  expect(firstBoard).toBeTruthy();
  expect(await board(bo)).toBe(firstBoard);

  await ada.getByRole("button", { name: "Skip ▸" }).click();
  const flash = ada.getByRole("status").filter({ hasText: "Skipped" });
  await expect(flash).toBeVisible();
  const answer = (await flash.locator("[data-answer]").innerText()).trim();
  await expect(ada.getByText(/^#2 ·/)).toBeVisible();

  await guess(bo).fill(answer);
  await guess(bo).press("Enter");
  await expect(bo.getByText("Cracked! +500")).toBeVisible();
  await expect(bo.getByRole("list", { name: "Scores" }).getByText(/You\s*1/)).toBeVisible();
  await shot(bo, "invites-10-racing");
  await shot(ada, "invites-10-racing-host");
  await expect(tv.getByRole("heading", { name: "Race!" })).toBeVisible();
  await expect(tv.getByRole("list", { name: "Race results" }).getByText("Bo")).toBeVisible();
  await shot(tv, "invites-10-tv-race");

  for (const [page, top] of [
    [ada, "Bo"],
    [bo, "You"],
  ] as const) {
    await expect(page.getByRole("heading", { name: "Time's up!" })).toBeVisible({ timeout: RACE_MS / TIME_SCALE + 10_000 });
    const first = page.getByRole("list", { name: "Race results" }).getByRole("listitem").first();
    await expect(first).toHaveText(new RegExp(`^1[\\s\\S]*${top}`));
  }
  await shot(bo, "invites-11-race-results", SCREENSHOT_SETTLE_MS);
  await shot(ada, "invites-11-race-results-host", SCREENSHOT_SETTLE_MS);
  await tv.close();

  await ada.getByRole("button", { name: "Play again" }).click();
  await expect(ada.locator("#players-h")).toBeVisible();
  await expect(bo.getByText(/Waiting for Ada/)).toBeVisible();
}

/** Mid-game, a seated player invites another friend from the room code in the header. */
async function inviteMidGame(ada: Page, cy: Page, baseURL: string, code: string, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Classic/ }).click();
  await ada.getByRole("button", { name: "Start game" }).click();
  await expect(ada.locator("#players-h")).toHaveCount(0);
  await ada.getByRole("button", { name: /Tap to invite friends/ }).click();
  const sheet = ada.getByRole("dialog", { name: "Invite friends" });
  await expect(sheet.getByText("They'll join in from the next round.")).toBeVisible();
  await sheet.getByRole("checkbox", { name: /Cy/ }).click();
  await shot(ada, "invites-8-midgame-sheet", SCREENSHOT_SETTLE_MS);
  await sheet.getByRole("button", { name: "Invite" }).click();
  await expect(ada.getByText("Invited 1 friend")).toBeVisible();
  await cy.goto(baseURL);
  const strip = cy.getByRole("region", { name: "Invites" });
  await expect(strip.getByText("Ada invited you")).toBeVisible();
  expect(await strip.getByRole("link", { name: "Play" }).getAttribute("href")).toMatch(new RegExp(`^/r/${code}\\?invite=`));
}

async function expectAcceptedInviteGoneFromHome(bo: Page, baseURL: string) {
  const invitesLoaded = bo.waitForResponse((res) => new URL(res.url()).pathname === "/api/invites");
  await bo.goto(baseURL);
  await expect(bo.getByRole("button", { name: "Create a room" })).toBeVisible();
  await invitesLoaded;
  await expect(bo.getByRole("region", { name: "Invites" })).toHaveCount(0);
}

/** An invite into a room that has ended (and was wiped) says so: it never makes or joins a blank room. */
async function expectEndedRoomSaysSo(bo: Page, baseURL: string, shot: (page: Page, name: string, settleMs?: number) => Promise<void>) {
  const ended = await unusedRoomCode(baseURL);
  let accepts = 0;
  bo.on("request", (req) => req.url().includes("/accept") && accepts++);
  await bo.goto(`${baseURL}/r/${ended}?invite=${randomBytes(10).toString("hex")}`);
  await expect(bo.getByText("This room has ended")).toBeVisible();
  await expect(bo.getByRole("link", { name: "Home" })).toBeVisible();
  await shot(bo, "invites-7-ended", SCREENSHOT_SETTLE_MS);
  expect(accepts).toBe(0);
  expect(okBody(await apiClient(baseURL).get(`/api/rooms/${ended}`), "room status").exists).toBe(false);
}

async function unusedRoomCode(baseURL: string) {
  const api = apiClient(baseURL, { token: newToken() });
  for (;;) {
    const code = Array.from(randomBytes(ROOM_CODE_LENGTH), (byte) => ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length]).join("");
    if (!okBody(await api.get(`/api/rooms/${code}`), "room status").exists) return code;
  }
}
