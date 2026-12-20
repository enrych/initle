// Invites in the browser.
//
// - Push (needs real Chrome): turning invite notifications on and off from the account sheet saves and removes this
//   browser's push subscription, the page mirrors the player token into IndexedDB for the service worker, and a push
//   reaching the service worker shows up in the open page. Real delivery can't be tested here (Chromium's push
//   service is Google's); invites.spec.ts covers sending. Push needs a regular (not incognito) profile and the full
//   browser, not the headless shell: hence a persistent context. Playwright's Chromium subscribes at
//   jmt17.google.com, which the Worker doesn't accept (only real push services), so this test is skipped unless
//   CHROME_PATH points at Google Chrome (fcm.googleapis.com).
// - Play with friends: Ada picks Bo on /play and starts a room, the lobby shows Bo invited, Bo plays the invite from
//   Home's Invites strip and lands in the room, Ada's lobby lists Bo. Guests get no picker. An invite to a room that
//   has ended says so and never makes a room.
// - Race: in that lobby Ada switches to Race · 1 min (TEST_TIME_SCALE runs that clock faster) and starts; both see
//   the same first board, Ada skips and reads the answer, Bo solves with it, time runs out, results rank Bo first (the
//   TV stage shows the live scoreboard), and Play again returns to the lobby. Then a Classic game for the mid-game invite.
// - Always: on an iPhone outside the Home Screen, install steps show only when the Worker has a VAPID key.
// - With a key: the ask screen's wording and when it asks again (stored { count, lastAt }), "Turn on" in the in-app
//   invite pop-up, the unblock steps when the browser blocks notifications, and the lobby's "Notified ✓" /
//   "Won't get a buzz" per invite.
// - NO_VAPID=1 (against a Worker without a VAPID key, by hand): nothing offers notifications.
import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserType, Page } from "@playwright/test";
import { TIME_SCALE } from "../playwright.config";
import { assert, createPlayer, fetch, storedMe, test, type ApiPlayer } from "./fixtures";

// Full Chromium, not the headless shell: the shell denies notifications whatever the context grants.
test.use(process.env.CHROME_PATH ? {} : { channel: "chromium" });

const pushKey = async (baseURL: string): Promise<string | null> => (await (await fetch(`${baseURL}/api/push/key`)).json()).key;

/** A persistent (non-incognito) profile, as push needs. */
async function pushContext(chromium: BrowserType, baseURL: string) {
  const profile = mkdtempSync(join(tmpdir(), "initle-push-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }),
    viewport: { width: 390, height: 844 },
  });
  await ctx.grantPermissions(["notifications"], { origin: baseURL });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${baseURL}/daily`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  return {
    ctx,
    page,
    close: async () => {
      await ctx.close();
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

test("no VAPID key: the account sheet has no notifications row", async ({ baseURL, playwright }) => {
  test.skip(!process.env.NO_VAPID, "set NO_VAPID=1 against a Worker without a VAPID key");
  assert((await pushKey(baseURL!)) === null, "NO_VAPID set, but the Worker has a VAPID key");
  const { page, close } = await pushContext(playwright.chromium, baseURL!);
  try {
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("dialog").waitFor({ timeout: 10000 });
    await page.waitForTimeout(1000);
    assert(!(await page.getByRole("dialog").getByText("Notifications", { exact: true }).count()), "the notifications row shows without a VAPID key");
  } finally {
    await close();
  }
});

test("push: subscribe, reload, in-page push, streak reminders, unsubscribe", async ({ baseURL, playwright }) => {
  test.skip(!process.env.CHROME_PATH || !!process.env.NO_VAPID, "set CHROME_PATH to Google Chrome (Playwright's Chromium push service isn't accepted)");
  const BASE = baseURL!;
  assert(await pushKey(BASE), "the Worker has no VAPID key (set one, or run with NO_VAPID=1)");
  const { ctx, page, close } = await pushContext(playwright.chromium, BASE);
  try {
    // The service worker reads the token from IndexedDB to decline from a notification.
    const tokens = await page.evaluate(
      () =>
        new Promise<{ idb?: string; local?: string }>((resolve) => {
          const open = indexedDB.open("initle", 1);
          open.onsuccess = () => {
            const get = open.result.transaction("kv").objectStore("kv").get("token");
            get.onsuccess = () => resolve({ idb: get.result, local: JSON.parse(localStorage.getItem("initle:identity") ?? "{}").token });
          };
          open.onerror = () => resolve({});
        }),
    );
    assert(tokens.idb && tokens.idb === tokens.local, `IndexedDB token ${tokens.idb} doesn't match the identity's`);

    // Turn invite notifications on from the account sheet.
    await page.getByRole("button", { name: "Sign in" }).click();
    const toggle = page.getByRole("dialog").getByRole("switch", { name: "Notifications", exact: true });
    await toggle.waitFor();
    assert((await toggle.getAttribute("aria-checked")) === "false", "notifications start on");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "POST", { timeout: 60000 });
    await toggle.click(); // the browser's first subscribe can take a while (it registers with its push service)
    const res = await saved.catch(() => {
      throw new Error(`no subscription was saved${errors.length ? `: ${errors.join("; ")}` : " (is the browser's push service reachable?)"}`);
    });
    assert(res.status() === 200, `POST /api/push answered ${res.status()}: ${await res.text()}`);
    const endpoint = JSON.parse(res.request().postData()!).endpoint;
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "true");

    // Still on after a reload, without saving again (same player, same endpoint).
    let posts = 0;
    page.on("request", (r) => r.url().endsWith("/api/push") && r.method() === "POST" && posts++);
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "true", null, { timeout: 10000 });
    assert(!posts, "a reload saved the subscription again");

    // With notifications on, the streak reminder (#91) can be turned off for the player, and stays off.
    const remind = page.getByRole("dialog").getByRole("switch", { name: "Streak reminders" });
    assert((await remind.getAttribute("aria-checked")) === "true", "streak reminders start off");
    const profile = page.waitForResponse((r) => r.url().endsWith("/api/me") && r.request().method() === "POST");
    await remind.click();
    assert(JSON.parse((await profile).request().postData()!).reminders === false, "turning streak reminders off didn't save it");
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Streak reminders"]')?.getAttribute("aria-checked") === "false");
    const meNow = await page.evaluate(async () => (await fetch("/api/me", { headers: { "x-initle-token": JSON.parse(localStorage.getItem("initle:identity")!).token } })).json());
    assert(meNow.reminders === false, "the server still has streak reminders on " + JSON.stringify(meNow));
    await page.keyboard.press("Escape");

    // A push reaching the service worker is passed on to the visible page.
    const cdp = await ctx.newCDPSession(page);
    const registered = new Promise<string>((resolve) => {
      cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
        const r = registrations.find((x) => x.scopeURL.startsWith(BASE));
        if (r) resolve(r.registrationId);
      });
    });
    await cdp.send("ServiceWorker.enable");
    const registrationId = await registered;
    const got = page.evaluate(
      () =>
        new Promise<any>((resolve) => {
          navigator.serviceWorker.addEventListener("message", (e) => e.data?.type === "push" && resolve(e.data.msg));
          setTimeout(() => resolve(null), 5000);
        }),
    );
    const msg = { kind: "invite", room: "ABCD", inviteId: "inv123", title: "Ada invited you to play Initle", body: "Race · 2 min · Movies" };
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(BASE).origin, registrationId, data: JSON.stringify(msg) });
    const passed = await got;
    assert(passed?.inviteId === msg.inviteId, `the page didn't get the push (got ${JSON.stringify(passed)})`);
    // ...and the page shows its own invite pop-up.
    await page.getByRole("dialog").getByText("Ada invited you to play Initle").waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");

    // Turn it off: the subscription is removed on the server and in the browser.
    const removed = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "DELETE");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("dialog").getByRole("switch", { name: "Notifications", exact: true }).click();
    const del = await removed;
    assert(del.status() === 200 && JSON.parse(del.request().postData()!).endpoint === endpoint, "turning off didn't delete the subscription");
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "false");
    assert(!(await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()))), "the browser is still subscribed");
  } finally {
    await close();
  }
});

test("iPhone outside the Home Screen: install steps only with a VAPID key", async ({ baseURL, newContext }) => {
  // The no-key case fakes /api/push/key (as production before VAPID): no steps, no row, and the ask record stays unset.
  const BASE = baseURL!;
  const key = await pushKey(BASE);
  const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  for (const noKey of key ? [false, true] : [true]) {
    const page = await (await newContext({ viewport: { width: 390, height: 844 }, userAgent })).newPage();
    if (noKey) await page.route("**/api/push/key", (r) => r.fulfill({ json: { key: null } }));
    await page.goto(BASE);
    await page.getByLabel("Your name").fill("Ivy");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Saved").waitFor();
    const keyAsked = page.waitForRequest((r) => r.url().endsWith("/api/push/key"), { timeout: 15000 });
    await page.goto(`${BASE}/play`);
    const steps = page.getByText("Add Initle to your Home Screen to get invites");
    if (noKey) {
      await keyAsked;
      await page.waitForTimeout(1500);
      assert(!(await steps.count()), "Home Screen steps shown on an iPhone without a VAPID key");
      assert(!(await page.evaluate(() => localStorage.getItem("initle:notifyAsked"))), "the ask record was set without a VAPID key");
      await page.goto(`${BASE}/daily`);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 10000 });
      await page.waitForTimeout(500);
      assert(!(await page.getByRole("dialog").getByText("Notifications", { exact: true }).count()), "the notifications row shows without a VAPID key");
    } else {
      await steps.waitFor({ timeout: 15000 });
    }
    await page.context().close();
  }
});

test("ask screen and re-ask, pop-up Turn on, unblock steps, lobby notified", async ({ baseURL, newContext, shot, ports }) => {
  const BASE = baseURL!;
  test.skip(!(await pushKey(BASE)), "the Worker has no VAPID key");
  const DAY = 24 * 60 * 60 * 1000;
  const pageErrors: string[] = [];
  const [ada, bo, cy] = [await createPlayer(BASE, "Ada"), await createPlayer(BASE, "Bo"), await createPlayer(BASE, "Cy")];
  const call = async (p: ApiPlayer, path: string, method = "GET", body?: object) => {
    const res = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", "x-initle-token": p.token }, body: body && JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    assert(res.ok, `${method} ${path} as ${p.name}: ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  for (const f of [bo, cy]) await call(ada, "/api/friends", "POST", { code: f.id });
  // Bo has notifications on somewhere: a localhost endpoint (PUSH_ALLOW_HTTP) nobody answers, so the send fails (best effort).
  const keys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
  await call(bo, "/api/push", "POST", { endpoint: `http://localhost:${ports.deadPush}/bo`, keys: { p256dh, auth: randomBytes(16).toString("base64url") } });

  /** A phone signed in as Ada; `blocked` makes the browser report notifications as denied. */
  const phone = async (blocked: boolean) => {
    const ctx = await newContext({ viewport: { width: 390, height: 844 }, ...(blocked ? {} : { permissions: ["notifications"] }) });
    await ctx.addInitScript(
      ([id, me, blocked]) => {
        if (!localStorage.getItem("initle:identity")) {
          localStorage.setItem("initle:identity", JSON.stringify(id));
          localStorage.setItem("initle:me", JSON.stringify(me));
        }
        if (blocked) Object.defineProperty(Notification, "permission", { get: () => "denied" });
      },
      [{ token: ada.token, name: "Ada", avatar: "🦊" }, ada.me, blocked] as const,
    );
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(`page error: ${e.message}`));
    return page;
  };
  const asked = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("initle:notifyAsked")!));
  /** Open /play with the stored ask record set to `value` (undefined: never asked); true if the ask screen shows. */
  const askShows = async (page: Page, value: unknown) => {
    await page.goto(`${BASE}/daily`);
    await page.evaluate((v) => (v === undefined ? localStorage.removeItem("initle:notifyAsked") : localStorage.setItem("initle:notifyAsked", JSON.stringify(v))), value);
    await page.goto(`${BASE}/play`);
    await page.getByText("Anyone else").waitFor({ timeout: 15000 });
    // The push key arrives, then the screen would open.
    return page
      .getByRole("dialog", { name: "Never miss a challenge" })
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      );
  };

  // The ask screen: first time, then at most twice more, each a week or more after the last.
  const page = await phone(false);
  assert(await askShows(page, undefined), "the ask screen didn't show the first time");
  const ask = page.getByRole("dialog", { name: "Never miss a challenge" });
  await ask.getByText("Turn on notifications and friends can invite you to a game even when Initle is closed. You'll only hear from us when a friend invites you or joins your room.").waitFor();
  await ask.getByRole("button", { name: "Turn on" }).waitFor();
  await shot(page, "invites-n1-ask", 600);
  if (process.env.SHOTS) {
    await page.setViewportSize({ width: 360, height: 780 }); // the narrowest common phone: title vs close button
    await shot(page, "invites-n1b-ask-360", 600);
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await ask.getByRole("button", { name: "Not now" }).click();
  assert((await asked(page))?.count === 1, `first ask stored ${JSON.stringify(await asked(page))}`);
  const now = Date.now();
  assert(!(await askShows(page, await asked(page))), "asked again right after Not now");
  assert(!(await askShows(page, { count: 1, lastAt: now - 6 * DAY })), "asked again after 6 days");
  assert(await askShows(page, { count: 1, lastAt: now - 8 * DAY }), "didn't ask again after 8 days");
  assert((await asked(page))?.count === 2, `second ask stored ${JSON.stringify(await asked(page))}`);
  assert(await askShows(page, { count: 2, lastAt: now - 8 * DAY }), "didn't ask a third time");
  assert(!(await askShows(page, { count: 3, lastAt: now - 30 * DAY })), "asked a fourth time");
  // An older build's "asked once" counts as one ask, made now.
  assert(!(await askShows(page, true)), "asked right after migrating the old flag");
  const migrated = await asked(page);
  assert(migrated?.count === 1 && Math.abs(migrated.lastAt - Date.now()) <= 60_000, `old flag migrated to ${JSON.stringify(migrated)}`);

  // An invite while the app is open, with notifications off here: the pop-up offers to turn them on.
  const popup = (p: Page) =>
    p.evaluate(() => {
      const msg = { kind: "invite", room: "BCDF", inviteId: "0123456789abcdef0123", title: "Bo invited you to play Initle", body: "Classic · 8 rounds" };
      navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "push", msg } }));
    });
  await popup(page);
  const notice = page.getByRole("dialog", { name: "Invite" });
  await notice.getByText("Get these even when Initle is closed").waitFor({ timeout: 5000 });
  await notice.getByRole("button", { name: "Turn on" }).waitFor();
  await shot(page, "invites-n2-popup-turn-on", 600);
  await page.keyboard.press("Escape");

  // The lobby: Bo has notifications on, Cy doesn't.
  const { code } = await call(ada, "/api/rooms", "POST", { invite: [bo.id, cy.id] });
  await page.goto(`${BASE}/r/${code}`);
  const row = (name: string) => page.locator("#players-h + ul li").filter({ hasText: name });
  await row("Bo").getByText("Notified ✓").waitFor({ timeout: 15000 });
  await row("Cy").getByText("Won't get a buzz").waitFor();
  assert(!(await row("Cy").getByText("Notified ✓").count()), "Cy shows as notified");
  await row("Cy").getByRole("button", { name: "Share the link too" }).waitFor();
  await shot(page, "invites-n3-lobby-notified", 600);

  // Blocked: never asked; the account sheet and the pop-up show how to unblock.
  const blocked = await phone(true);
  assert(!(await askShows(blocked, undefined)), "the ask screen showed while notifications are blocked");
  await blocked.goto(`${BASE}/daily`);
  await blocked.getByRole("button", { name: "Sign in" }).click();
  const account = blocked.getByRole("dialog");
  await account.getByText("Blocked on this browser").waitFor({ timeout: 10000 });
  await account.getByText("How to turn on").click();
  await account.getByText("Click the icon left of the address → Site settings → Notifications → Allow, then reload.").waitFor();
  await shot(blocked, "invites-n4-account-blocked", 600);
  await blocked.keyboard.press("Escape");
  await popup(blocked);
  await blocked.getByRole("dialog", { name: "Invite" }).getByText("How to turn on").waitFor({ timeout: 5000 });
  assert(!(await blocked.getByRole("dialog", { name: "Invite" }).getByRole("button", { name: "Turn on" }).count()), "the pop-up offers Turn on while blocked");
  assert(pageErrors.length === 0, pageErrors.join("; "));
});

test("play with friends: picker, invite, accept from Home, race, mid-game invite, ended room", async ({ baseURL, newContext, shot }) => {
  const BASE = baseURL!;
  const key = await pushKey(BASE);
  // Notifications granted, as on a phone where the player allowed them: otherwise incognito says "denied" and nothing asks.
  const phone = { viewport: { width: 390, height: 844 }, permissions: ["notifications"] };
  const errors: string[] = [];
  const player = async (name: string) => {
    const page = await (await newContext(phone)).newPage();
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    return page;
  };
  const ada = await player("Ada");
  const bo = await player("Bo");

  // A new visitor gets a player silently on their first visit (#44), but with no friends yet sees no picker.
  // Their nickname stays unpicked on the device, so room links still ask for one.
  const guest = await player("Guest");
  await guest.goto(`${BASE}/play`);
  await guest.getByRole("button", { name: "Create a room" }).waitFor({ timeout: 15000 });
  await guest.waitForFunction(() => localStorage.getItem("initle:me"), null, { timeout: 15000 });
  assert(!(await guest.getByRole("checkbox").count()), "a new visitor sees the friends picker");
  const fresh = await guest.evaluate(() => ({ me: JSON.parse(localStorage.getItem("initle:me")!), name: JSON.parse(localStorage.getItem("initle:identity") ?? "{}").name ?? "" }));
  assert(/^[A-Z0-9]{6,7}$/.test(fresh.me?.id ?? "") && !Object.keys(fresh.me).some((k) => /account/i.test(k)), "new visitor's player " + JSON.stringify(fresh.me));
  assert(!fresh.name, "opening /play picked a nickname on the device: " + fresh.name);

  // Ada and Bo become friends.
  await ada.goto(BASE);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByRole("button", { name: "Save", exact: true }).click();
  await ada.getByText("Saved").waitFor();
  await ada.goto(`${BASE}/friends`);
  await ada.getByText("Your friend code").waitFor({ timeout: 15000 });
  const adaId = (await storedMe(ada)).id;
  await bo.goto(`${BASE}/f/${adaId}`);
  await bo.getByText("wants to be friends").waitFor({ timeout: 15000 });
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: /Add friend/ }).click();
  await bo.waitForURL(/\/daily/, { timeout: 15000 });
  const boId = (await storedMe(bo)).id;
  // Cy too: invited later, mid-game.
  const cy = await player("Cy");
  await cy.goto(`${BASE}/f/${adaId}`);
  await cy.getByText("wants to be friends").waitFor({ timeout: 15000 });
  await cy.getByLabel("Your name").fill("Cy");
  await cy.getByRole("button", { name: /Add friend/ }).click();
  await cy.waitForURL(/\/daily/, { timeout: 15000 });

  // Ada's friends list: Bo is "active now", and the play link preselects him on /play.
  await ada.reload();
  const boRow = ada.locator("li", { hasText: "Bo" }).filter({ hasText: "active now" });
  await boRow.first().waitFor({ timeout: 15000 });
  await ada.getByRole("link", { name: "Play with Bo" }).click();
  await ada.waitForURL(new RegExp(`/play\\?with=${boId}$`));
  // First visit to Play with friends: the notifications explainer (only when the Worker can push).
  if (key && (await ada.evaluate(() => Notification.permission)) === "granted") {
    await ada.getByRole("dialog", { name: "Never miss a challenge" }).waitFor({ timeout: 10000 });
    await shot(ada, "invites-1-notify-prompt", 600);
    await ada.getByRole("button", { name: "Not now" }).click();
  }
  const tick = ada.getByRole("checkbox", { name: /Bo/ });
  await tick.waitFor({ timeout: 15000 });
  assert((await tick.getAttribute("aria-checked")) === "true", "?with= didn't preselect Bo");
  await tick.click();
  assert((await tick.getAttribute("aria-checked")) === "false", "tapping Bo didn't untick him");
  assert(await ada.getByRole("button", { name: "Start room" }).isDisabled(), "Start room works with nobody picked");
  await tick.click();
  await shot(ada, "invites-2-play", 600);
  await ada.getByRole("button", { name: "Start room" }).click();
  await ada.waitForURL(/\/r\/[A-Z]{4,5}$/, { timeout: 15000 });
  const code = ada.url().split("/").pop()!;
  const invited = ada.getByRole("listitem").filter({ hasText: "Bo" }).filter({ hasText: "Invited" });
  await invited.waitFor({ timeout: 15000 });
  await shot(ada, "invites-3-lobby-invited", 600);

  // Inviting from the lobby: Bo is already invited, so he isn't offered again; Cy is.
  await ada.getByRole("button", { name: "Invite friends", exact: true }).click();
  const sheet = ada.getByRole("dialog", { name: "Invite friends" });
  await sheet.getByText("Share link").waitFor();
  await sheet.getByText("1 already here or invited.").waitFor({ timeout: 15000 });
  assert(!(await sheet.getByRole("checkbox", { name: /Bo/ }).count()), "the lobby offers Bo again");
  assert(await sheet.getByRole("checkbox", { name: /Cy/ }).count(), "the lobby doesn't offer Cy");
  await shot(ada, "invites-4-lobby-sheet", 600);
  await sheet.getByRole("button", { name: "Close" }).click();

  // Bo's Home shows the invite; Play takes him into the room and accepts after joining.
  await bo.goto(BASE);
  const strip = bo.getByRole("region", { name: "Invites" });
  await strip.getByText("Ada invited you").waitFor({ timeout: 15000 });
  await shot(bo, "invites-5-home-invites", 600);
  const isAccept = (url: string) => /\/api\/invites\/[0-9a-f]+\/accept$/.test(url);
  const accepted = bo.waitForResponse((r) => isAccept(r.url()), { timeout: 15000 });
  // Bo holds a seat once a view names him ("me" is empty until the join succeeds).
  let joined = false;
  let acceptedEarly = false;
  bo.on("websocket", (ws) => ws.on("framereceived", (f) => typeof f.payload === "string" && /"me":"[^"]/.test(f.payload) && (joined = true)));
  bo.on("request", (r) => isAccept(r.url()) && !joined && (acceptedEarly = true));
  await strip.getByRole("link", { name: "Play" }).click();
  const res = await accepted;
  assert(res.status() === 200, `accept answered ${res.status()}`);
  assert(!acceptedEarly, "the invite was accepted before Bo's socket joined the room");
  await bo.waitForURL(new RegExp(`/r/${code}$`), { timeout: 15000 });
  await bo.getByText(/Waiting for Ada/).waitFor({ timeout: 15000 });

  // Ada's lobby: Bo moved from the invites into the players.
  await ada.locator("#players-h + ul").getByText("Bo").waitFor({ timeout: 15000 });
  assert(!(await invited.count()), "Bo still shows as invited after joining");
  await shot(ada, "invites-6-lobby-joined", 600);

  await test.step("race", async () => {
    // 1 min in the room; the test Worker's TEST_TIME_SCALE runs the clock faster.
    await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Race/ }).click();
    await ada.getByRole("radiogroup", { name: "Race time" }).getByRole("radio", { name: "1 min" }).click();
    // Bo's summary shows the length the room actually took.
    const summary = bo.locator("dl");
    await summary.getByText("Race", { exact: true }).waitFor({ timeout: 10000 });
    await summary.getByText("1 min", { exact: true }).waitFor({ timeout: 10000 });
    assert(!(await ada.getByRole("heading", { name: "Rounds" }).count()), "race settings still show rounds");
    await shot(ada, "invites-9-race-lobby", 600);
    await shot(bo, "invites-9-race-lobby-guest", 600);

    // The TV stage follows along.
    const tv = await (await newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await tv.goto(`${BASE}/stage/${code}`);
    await tv.getByText(code).first().waitFor({ timeout: 15000 });

    await ada.getByRole("button", { name: "Start race" }).click();
    const guess = (p: Page) => p.getByRole("textbox", { name: "Your guess" });
    await guess(ada).waitFor({ timeout: 15000 });
    await guess(bo).waitFor({ timeout: 15000 });
    const board = (p: Page) => p.getByRole("img").first().getAttribute("aria-label");
    const first = await board(ada);
    assert(first && first === (await board(bo)), `different first boards: ${first} / ${await board(bo)}`);

    // Ada skips: the answer flashes up, and she's on puzzle #2.
    await ada.getByRole("button", { name: "Skip ▸" }).click();
    const flash = ada.getByRole("status").filter({ hasText: "Skipped" });
    await flash.waitFor({ timeout: 5000 });
    const answer = (await flash.locator("[data-answer]").innerText()).trim();
    await ada.getByText(/^#2 ·/).waitFor({ timeout: 5000 });

    // Bo cracks it with her answer at the first stage.
    await guess(bo).fill(answer);
    await guess(bo).press("Enter");
    await bo.getByText("Cracked! +500").waitFor({ timeout: 5000 });
    await bo.getByRole("list", { name: "Scores" }).getByText(/You\s*1/).waitFor({ timeout: 5000 });
    await shot(bo, "invites-10-racing");
    await shot(ada, "invites-10-racing-host");
    await tv.getByRole("heading", { name: "Race!" }).waitFor({ timeout: 5000 });
    await tv.getByRole("list", { name: "Race results" }).getByText("Bo").waitFor();
    await shot(tv, "invites-10-tv-race");

    // Time's up: Bo is first on both phones.
    for (const [p, top] of [
      [ada, "Bo"],
      [bo, "You"],
    ] as const) {
      await p.getByRole("heading", { name: "Time's up!" }).waitFor({ timeout: 60000 / TIME_SCALE + 10000 });
      const row = p.getByRole("list", { name: "Race results" }).getByRole("listitem").first();
      const text = await row.innerText();
      assert(text.startsWith("1") && text.includes(top), `results don't rank Bo first: ${text.replace(/\s+/g, " ")}`);
    }
    await shot(bo, "invites-11-race-results", 600);
    await shot(ada, "invites-11-race-results-host", 600);
    await tv.close();

    await ada.getByRole("button", { name: "Play again" }).click();
    await ada.locator("#players-h").waitFor({ timeout: 10000 });
    await bo.getByText(/Waiting for Ada/).waitFor({ timeout: 10000 });
  });

  // Mid-game: a seated player invites another friend from the room code in the header.
  await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Classic/ }).click();
  await ada.getByRole("button", { name: "Start game" }).click();
  const codeButton = ada.getByRole("button", { name: /Tap to invite friends/ });
  await ada.locator("#players-h").waitFor({ state: "detached", timeout: 15000 }); // left the lobby
  await codeButton.click();
  const gameSheet = ada.getByRole("dialog", { name: "Invite friends" });
  await gameSheet.getByText("They'll join in from the next round.").waitFor();
  await gameSheet.getByRole("checkbox", { name: /Cy/ }).click();
  await shot(ada, "invites-8-midgame-sheet", 600);
  await gameSheet.getByRole("button", { name: "Invite" }).click();
  await ada.getByText("Invited 1 friend").waitFor({ timeout: 15000 });
  await cy.goto(BASE);
  await cy.getByRole("region", { name: "Invites" }).getByText("Ada invited you").waitFor({ timeout: 15000 });
  const cyRoom = await cy.getByRole("region", { name: "Invites" }).getByRole("link", { name: "Play" }).getAttribute("href");
  assert(cyRoom?.startsWith(`/r/${code}?invite=`), `Cy's invite points at ${cyRoom}, not room ${code}`);

  // The invite is gone from Bo's Home.
  await bo.goto(BASE);
  await bo.getByRole("button", { name: "Create a room" }).waitFor();
  await bo.waitForTimeout(1000);
  assert(!(await bo.getByRole("region", { name: "Invites" }).count()), "an accepted invite still shows on Home");

  // An invite into a room that has ended (and was wiped): say so, never make or join a blank room.
  let ended: string;
  do ended = Array.from({ length: 4 }, () => "BCDFGHJKLMNPQRSTVWXZ"[Math.floor(Math.random() * 20)]).join("");
  while ((await (await fetch(`${BASE}/api/rooms/${ended}`)).json()).exists);
  let acceptCalls = 0;
  bo.on("request", (r) => r.url().includes("/accept") && acceptCalls++);
  await bo.goto(`${BASE}/r/${ended}?invite=${randomBytes(10).toString("hex")}`);
  await bo.getByText("This room has ended").waitFor({ timeout: 15000 });
  await bo.getByRole("link", { name: "Home" }).waitFor();
  await shot(bo, "invites-7-ended", 600);
  assert(!acceptCalls, "accepted an invite into a room that has ended");
  assert(!(await (await fetch(`${BASE}/api/rooms/${ended}`)).json()).exists, "opening an ended invite created the room");

  assert(errors.length === 0, `page errors: ${errors.join("; ")}`);
});
