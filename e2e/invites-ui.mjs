// Browser end-to-end test for invites.
//
// 1. Push (needs real Chrome): turning invite notifications on and off from the account sheet saves and
//    removes this browser's push subscription, the page mirrors the player token into IndexedDB for the
//    service worker, and a push reaching the service worker shows up in the open page. Real delivery can't
//    be tested here (Chromium's push service is Google's); e2e/invites.mjs covers sending. Push needs a
//    regular (not incognito) profile and the full browser, not the headless shell: hence a persistent
//    context. Playwright's Chromium subscribes at jmt17.google.com, which the Worker doesn't accept (only
//    real push services), so this part is skipped unless CHROME_PATH points at Google Chrome (fcm.googleapis.com).
// 2. Play with friends (any Chromium): Ada picks Bo on /play and starts a room, the lobby shows Bo invited,
//    Bo plays the invite from Home's Invites strip and lands in the room, Ada's lobby lists Bo. Guests get
//    no picker. An invite to a room that has ended says so and never makes a room.
// 3. Race (any Chromium): in that lobby Ada switches to Race · 1 min (a test Worker with TEST_TIME_SCALE runs
//    that clock faster) and starts; both see the same first board, Ada skips and reads
//    the answer, Bo solves with it, time runs out, results rank Bo first (the TV stage shows the live
//    scoreboard), and Play again returns to the lobby. Then a Classic game for the mid-game invite.
//
// The Worker must run with a VAPID key pair (scripts/e2e.sh makes a fresh one per run).
// NO_VAPID=1: the Worker runs without a VAPID key; checks that nothing offers notifications, then part 2.
// Always: on an iPhone outside the Home Screen, install steps show only when the Worker has a key.
// With a key: the ask screen's wording and when it asks again (stored { count, lastAt }), "Turn on" in the
// in-app invite pop-up, the unblock steps when the browser blocks notifications, and the lobby's
// "Notified ✓" / "Won't get a buzz" per invite.
// Usage: [NO_VAPID=1] [CHROME_PATH=...] [PART=asks|play] node e2e/invites-ui.mjs [baseUrl] [screenshotDir]
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { distinctClients } from "./client.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PORTS, TIME_SCALE } from "./ports.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.argv[2] ?? "http://localhost:8787";
const SHOTS = process.argv[3] || null;
const fail = (msg) => {
  console.error(`INVITES UI E2E FAILED: ${msg}`);
  process.exit(1);
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.waitForTimeout(600); // let entrance animations settle
  await page.screenshot({ path: `${SHOTS}/invites-${name}.png` });
};

const { key } = await (await fetch(`${BASE}/api/push/key`)).json();
// PART=asks (parts 1 and the checks below) or PART=play (parts 2 and 3) runs one half; scripts/e2e.sh runs both at once.
const PART = process.env.PART;
if (PART !== "play") {
  if (process.env.NO_VAPID) await noVapidChecks();
  else if (process.env.CHROME_PATH) await pushChecks();
  else console.log("SKIP push subscribe checks: set CHROME_PATH to Google Chrome (Playwright's Chromium push service isn't accepted)");
  await iphoneChecks();
  if (key) await notifyChecks();
}
if (PART !== "asks") await playWithFriends();
console.log("INVITES UI E2E PASSED");

/** A persistent (non-incognito) profile, as push needs. */
async function pushContext() {
  const profile = mkdtempSync(join(tmpdir(), "initle-push-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }),
    viewport: { width: 390, height: 844 },
  });
  await ctx.grantPermissions(["notifications"], { origin: BASE });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${BASE}/daily`);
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

// No key: the account sheet has no notifications row at all.
async function noVapidChecks() {
  if (key !== null) fail("NO_VAPID set, but the Worker has a VAPID key");
  const { page, close } = await pushContext();
  try {
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("dialog").waitFor({ timeout: 10000 });
    await page.waitForTimeout(1000);
    if (await page.getByRole("dialog").getByText("Notifications", { exact: true }).count()) fail("the notifications row shows without a VAPID key");
    console.log("ok: no VAPID key, nothing offers notifications");
  } finally {
    await close();
  }
}

/**
 * iPhone Safari outside the Home Screen: "Add to Home Screen" steps only when the Worker can push. The
 * no-key case fakes /api/push/key (as production before VAPID): no steps, no row, and the ask record stays unset.
 */
async function iphoneChecks() {
  const browser = distinctClients(await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }));
  const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  try {
    for (const noKey of key ? [false, true] : [true]) {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent })).newPage();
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
        if (await steps.count()) fail("Home Screen steps shown on an iPhone without a VAPID key");
        if (await page.evaluate(() => localStorage.getItem("initle:notifyAsked"))) fail("the ask record was set without a VAPID key");
        await page.goto(`${BASE}/daily`);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.getByRole("dialog").waitFor({ timeout: 10000 });
        await page.waitForTimeout(500);
        if (await page.getByRole("dialog").getByText("Notifications", { exact: true }).count()) fail("the notifications row shows without a VAPID key");
      } else {
        await steps.waitFor({ timeout: 15000 });
      }
      await page.context().close();
    }
    console.log("ok: iPhone Home Screen steps only with a VAPID key");
  } finally {
    await browser.close();
  }
}

async function pushChecks() {
  if (!key) fail("the Worker has no VAPID key (set one, or run with NO_VAPID=1)");
  const { ctx, page, close } = await pushContext();
  try {
    // The service worker reads the token from IndexedDB to decline from a notification.
    const tokens = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open("initle", 1);
          open.onsuccess = () => {
            const get = open.result.transaction("kv").objectStore("kv").get("token");
            get.onsuccess = () => resolve({ idb: get.result, local: JSON.parse(localStorage.getItem("initle:identity") ?? "{}").token });
          };
          open.onerror = () => resolve({});
        }),
    );
    if (!tokens.idb || tokens.idb !== tokens.local) fail(`IndexedDB token ${tokens.idb} doesn't match the identity's`);

    // Turn invite notifications on from the account sheet.
    await page.getByRole("button", { name: "Sign in" }).click();
    const toggle = page.getByRole("dialog").getByRole("switch", { name: "Notifications", exact: true });
    await toggle.waitFor();
    if ((await toggle.getAttribute("aria-checked")) !== "false") fail("notifications start on");
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "POST", { timeout: 60000 });
    await toggle.click(); // the browser's first subscribe can take a while (it registers with its push service)
    const res = await saved.catch(() => fail(`no subscription was saved${errors.length ? `: ${errors.join("; ")}` : " (is the browser's push service reachable?)"}`));
    if (res.status() !== 200) fail(`POST /api/push answered ${res.status()}: ${await res.text()}`);
    const endpoint = JSON.parse(res.request().postData()).endpoint;
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "true");

    // Still on after a reload, without saving again (same player, same endpoint).
    let posts = 0;
    page.on("request", (r) => r.url().endsWith("/api/push") && r.method() === "POST" && posts++);
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "true", null, { timeout: 10000 });
    if (posts) fail("a reload saved the subscription again");

    // With notifications on, the streak reminder (#91) can be turned off for the player, and stays off.
    const remind = page.getByRole("dialog").getByRole("switch", { name: "Streak reminders" });
    if ((await remind.getAttribute("aria-checked")) !== "true") fail("streak reminders start off");
    const profile = page.waitForResponse((r) => r.url().endsWith("/api/me") && r.request().method() === "POST");
    await remind.click();
    if (JSON.parse((await profile).request().postData()).reminders !== false) fail("turning streak reminders off didn't save it");
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Streak reminders"]')?.getAttribute("aria-checked") === "false");
    const meNow = await page.evaluate(async () => (await fetch("/api/me", { headers: { "x-initle-token": JSON.parse(localStorage.getItem("initle:identity")).token } })).json());
    if (meNow.reminders !== false) fail("the server still has streak reminders on " + JSON.stringify(meNow));
    await page.keyboard.press("Escape");

    // A push reaching the service worker is passed on to the visible page.
    const cdp = await ctx.newCDPSession(page);
    const registered = new Promise((resolve) => {
      cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
        const r = registrations.find((x) => x.scopeURL.startsWith(BASE));
        if (r) resolve(r.registrationId);
      });
    });
    await cdp.send("ServiceWorker.enable");
    const registrationId = await registered;
    const got = page.evaluate(
      () =>
        new Promise((resolve) => {
          navigator.serviceWorker.addEventListener("message", (e) => e.data?.type === "push" && resolve(e.data.msg));
          setTimeout(() => resolve(null), 5000);
        }),
    );
    const msg = { kind: "invite", room: "ABCD", inviteId: "inv123", title: "Ada invited you to play Initle", body: "Race · 2 min · Movies" };
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(BASE).origin, registrationId, data: JSON.stringify(msg) });
    const passed = await got;
    if (passed?.inviteId !== msg.inviteId) fail(`the page didn't get the push (got ${JSON.stringify(passed)})`);
    // ...and the page shows its own invite pop-up.
    await page.getByRole("dialog").getByText("Ada invited you to play Initle").waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");

    // Turn it off: the subscription is removed on the server and in the browser.
    const removed = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "DELETE");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("dialog").getByRole("switch", { name: "Notifications", exact: true }).click();
    const del = await removed;
    if (del.status() !== 200 || JSON.parse(del.request().postData()).endpoint !== endpoint) fail("turning off didn't delete the subscription");
    await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Notifications"]')?.getAttribute("aria-checked") === "false");
    if (await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()))) fail("the browser is still subscribed");
    console.log("ok: push subscribe, reload, in-page push, unsubscribe");
  } finally {
    await close();
  }
}

/** A player made over HTTP (token, profile), to hand to a page or to call the API as. */
async function apiPlayer(name) {
  const token = randomBytes(16).toString("hex");
  const call = async (path, method = "GET", body) => {
    const res = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", "x-initle-token": token }, body: body && JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) fail(`${method} ${path} as ${name}: ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  const me = await call("/api/me", "POST", { name, avatar: "🦊" });
  return { name, token, me, id: me.id, call };
}

async function notifyChecks() {
  const browser = distinctClients(await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }));
  const DAY = 24 * 60 * 60 * 1000;
  try {
    const [ada, bo, cy] = [await apiPlayer("Ada"), await apiPlayer("Bo"), await apiPlayer("Cy")];
    for (const f of [bo, cy]) await ada.call("/api/friends", "POST", { code: f.id });
    // Bo has notifications on somewhere: a localhost endpoint (PUSH_ALLOW_HTTP) nobody answers, so the send fails (best effort).
    const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const p256dh = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
    await bo.call("/api/push", "POST", { endpoint: `http://localhost:${PORTS.deadPush}/bo`, keys: { p256dh, auth: randomBytes(16).toString("base64url") } });

    /** A phone signed in as Ada; `blocked` makes the browser report notifications as denied. */
    const phone = async (blocked) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ...(blocked ? {} : { permissions: ["notifications"] }) });
      await ctx.addInitScript(
        ([id, me, blocked]) => {
          if (!localStorage.getItem("initle:identity")) {
            localStorage.setItem("initle:identity", JSON.stringify(id));
            localStorage.setItem("initle:me", JSON.stringify(me));
          }
          if (blocked) Object.defineProperty(Notification, "permission", { get: () => "denied" });
        },
        [{ token: ada.token, name: "Ada", avatar: "🦊" }, ada.me, blocked],
      );
      const page = await ctx.newPage();
      page.on("pageerror", (e) => fail(`page error: ${e.message}`));
      return page;
    };
    const asked = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("initle:notifyAsked")));
    /** Open /play with the stored ask record set to `value` (undefined: never asked); true if the ask screen shows. */
    const askShows = async (page, value) => {
      await page.goto(`${BASE}/daily`);
      await page.evaluate((v) => (v === undefined ? localStorage.removeItem("initle:notifyAsked") : localStorage.setItem("initle:notifyAsked", JSON.stringify(v))), value);
      await page.goto(`${BASE}/play`);
      await page.getByText("Anyone else").waitFor({ timeout: 15000 });
      // The push key arrives, then the screen would open.
      return page
        .getByRole("dialog", { name: "Never miss a challenge" })
        .waitFor({ timeout: 4000 })
        .then(() => true, () => false);
    };

    // The ask screen: first time, then at most twice more, each a week or more after the last.
    const page = await phone(false);
    if (!(await askShows(page, undefined))) fail("the ask screen didn't show the first time");
    const ask = page.getByRole("dialog", { name: "Never miss a challenge" });
    await ask.getByText("Turn on notifications and friends can invite you to a game even when Initle is closed. You'll only hear from us when a friend invites you or joins your room.").waitFor();
    await ask.getByRole("button", { name: "Turn on" }).waitFor();
    await shot(page, "n1-ask");
    if (SHOTS) {
      await page.setViewportSize({ width: 360, height: 780 }); // the narrowest common phone: title vs close button
      await shot(page, "n1b-ask-360");
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await ask.getByRole("button", { name: "Not now" }).click();
    if ((await asked(page))?.count !== 1) fail(`first ask stored ${JSON.stringify(await asked(page))}`);
    const now = Date.now();
    if (await askShows(page, await asked(page))) fail("asked again right after Not now");
    if (await askShows(page, { count: 1, lastAt: now - 6 * DAY })) fail("asked again after 6 days");
    if (!(await askShows(page, { count: 1, lastAt: now - 8 * DAY }))) fail("didn't ask again after 8 days");
    if ((await asked(page))?.count !== 2) fail(`second ask stored ${JSON.stringify(await asked(page))}`);
    if (!(await askShows(page, { count: 2, lastAt: now - 8 * DAY }))) fail("didn't ask a third time");
    if (await askShows(page, { count: 3, lastAt: now - 30 * DAY })) fail("asked a fourth time");
    // An older build's "asked once" counts as one ask, made now.
    if (await askShows(page, true)) fail("asked right after migrating the old flag");
    const migrated = await asked(page);
    if (migrated?.count !== 1 || Math.abs(migrated.lastAt - Date.now()) > 60_000) fail(`old flag migrated to ${JSON.stringify(migrated)}`);

    // An invite while the app is open, with notifications off here: the pop-up offers to turn them on.
    const popup = (p) =>
      p.evaluate(() => {
        const msg = { kind: "invite", room: "BCDF", inviteId: "0123456789abcdef0123", title: "Bo invited you to play Initle", body: "Classic · 8 rounds" };
        navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "push", msg } }));
      });
    await popup(page);
    const notice = page.getByRole("dialog", { name: "Invite" });
    await notice.getByText("Get these even when Initle is closed").waitFor({ timeout: 5000 });
    await notice.getByRole("button", { name: "Turn on" }).waitFor();
    await shot(page, "n2-popup-turn-on");
    await page.keyboard.press("Escape");

    // The lobby: Bo has notifications on, Cy doesn't.
    const { code } = await ada.call("/api/rooms", "POST", { invite: [bo.id, cy.id] });
    await page.goto(`${BASE}/r/${code}`);
    const row = (name) => page.locator("#players-h + ul li").filter({ hasText: name });
    await row("Bo").getByText("Notified ✓").waitFor({ timeout: 15000 });
    await row("Cy").getByText("Won't get a buzz").waitFor();
    if (await row("Cy").getByText("Notified ✓").count()) fail("Cy shows as notified");
    await row("Cy").getByRole("button", { name: "Share the link too" }).waitFor();
    await shot(page, "n3-lobby-notified");

    // Blocked: never asked; the account sheet and the pop-up show how to unblock.
    const blocked = await phone(true);
    if (await askShows(blocked, undefined)) fail("the ask screen showed while notifications are blocked");
    await blocked.goto(`${BASE}/daily`);
    await blocked.getByRole("button", { name: "Sign in" }).click();
    const account = blocked.getByRole("dialog");
    await account.getByText("Blocked on this browser").waitFor({ timeout: 10000 });
    await account.getByText("How to turn on").click();
    await account.getByText("Click the icon left of the address → Site settings → Notifications → Allow, then reload.").waitFor();
    await shot(blocked, "n4-account-blocked");
    await blocked.keyboard.press("Escape");
    await popup(blocked);
    await blocked.getByRole("dialog", { name: "Invite" }).getByText("How to turn on").waitFor({ timeout: 5000 });
    if (await blocked.getByRole("dialog", { name: "Invite" }).getByRole("button", { name: "Turn on" }).count()) fail("the pop-up offers Turn on while blocked");
    console.log("ok: ask screen and re-ask, pop-up Turn on, unblock steps, lobby notified");
  } finally {
    await browser.close();
  }
}

async function playWithFriends() {
  // Full Chromium, not the headless shell: the shell denies notifications whatever the context grants.
  const browser = distinctClients(await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }));
  // Notifications granted, as on a phone where the player allowed them: otherwise incognito says "denied" and nothing asks.
  const phone = { viewport: { width: 390, height: 844 }, permissions: ["notifications"] };
  const errors = [];
  const player = async (name) => {
    const page = await (await browser.newContext(phone)).newPage();
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    return page;
  };
  try {
    const ada = await player("Ada");
    const bo = await player("Bo");

    // A new visitor gets a player silently on their first visit (#44), but with no friends yet sees no picker.
    // Their nickname stays unpicked on the device, so room links still ask for one.
    const guest = await player("Guest");
    await guest.goto(`${BASE}/play`);
    await guest.getByRole("button", { name: "Create a room" }).waitFor({ timeout: 15000 });
    await guest.waitForFunction(() => localStorage.getItem("initle:me"), null, { timeout: 15000 });
    if (await guest.getByRole("checkbox").count()) fail("a new visitor sees the friends picker");
    const fresh = await guest.evaluate(() => ({ me: JSON.parse(localStorage.getItem("initle:me")), name: JSON.parse(localStorage.getItem("initle:identity") ?? "{}").name ?? "" }));
    if (!/^[A-Z0-9]{6,7}$/.test(fresh.me?.id ?? "") || Object.keys(fresh.me).some((k) => /account/i.test(k))) fail("new visitor's player " + JSON.stringify(fresh.me));
    if (fresh.name) fail("opening /play picked a nickname on the device: " + fresh.name);

    // Ada and Bo become friends.
    await ada.goto(BASE);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByRole("button", { name: "Save", exact: true }).click();
    await ada.getByText("Saved").waitFor();
    await ada.goto(`${BASE}/friends`);
    await ada.getByText("Your friend code").waitFor({ timeout: 15000 });
    const adaId = await ada.evaluate(() => JSON.parse(localStorage.getItem("initle:me")).id);
    await bo.goto(`${BASE}/f/${adaId}`);
    await bo.getByText("wants to be friends").waitFor({ timeout: 15000 });
    await bo.getByLabel("Your name").fill("Bo");
    await bo.getByRole("button", { name: /Add friend/ }).click();
    await bo.waitForURL(/\/daily/, { timeout: 15000 });
    const boId = await bo.evaluate(() => JSON.parse(localStorage.getItem("initle:me")).id);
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
      await shot(ada, "1-notify-prompt");
      await ada.getByRole("button", { name: "Not now" }).click();
    }
    const tick = ada.getByRole("checkbox", { name: /Bo/ });
    await tick.waitFor({ timeout: 15000 });
    if ((await tick.getAttribute("aria-checked")) !== "true") fail("?with= didn't preselect Bo");
    await tick.click();
    if ((await tick.getAttribute("aria-checked")) !== "false") fail("tapping Bo didn't untick him");
    if (!(await ada.getByRole("button", { name: "Start room" }).isDisabled())) fail("Start room works with nobody picked");
    await tick.click();
    await shot(ada, "2-play");
    await ada.getByRole("button", { name: "Start room" }).click();
    await ada.waitForURL(/\/r\/[A-Z]{4,5}$/, { timeout: 15000 });
    const code = ada.url().split("/").pop();
    const invited = ada.getByRole("listitem").filter({ hasText: "Bo" }).filter({ hasText: "Invited" });
    await invited.waitFor({ timeout: 15000 });
    await shot(ada, "3-lobby-invited");

    // Inviting from the lobby: Bo is already invited, so he isn't offered again; Cy is.
    await ada.getByRole("button", { name: "Invite friends", exact: true }).click();
    const sheet = ada.getByRole("dialog", { name: "Invite friends" });
    await sheet.getByText("Share link").waitFor();
    await sheet.getByText("1 already here or invited.").waitFor({ timeout: 15000 });
    if (await sheet.getByRole("checkbox", { name: /Bo/ }).count()) fail("the lobby offers Bo again");
    if (!(await sheet.getByRole("checkbox", { name: /Cy/ }).count())) fail("the lobby doesn't offer Cy");
    await shot(ada, "4-lobby-sheet");
    await sheet.getByRole("button", { name: "Close" }).click();

    // Bo's Home shows the invite; Play takes him into the room and accepts after joining.
    await bo.goto(BASE);
    const strip = bo.getByRole("region", { name: "Invites" });
    await strip.getByText("Ada invited you").waitFor({ timeout: 15000 });
    await shot(bo, "5-home-invites");
    const isAccept = (url) => /\/api\/invites\/[0-9a-f]+\/accept$/.test(url);
    const accepted = bo.waitForResponse((r) => isAccept(r.url()), { timeout: 15000 });
    // Bo holds a seat once a view names him ("me" is empty until the join succeeds).
    let joined = false;
    let acceptedEarly = false;
    bo.on("websocket", (ws) => ws.on("framereceived", (f) => typeof f.payload === "string" && /"me":"[^"]/.test(f.payload) && (joined = true)));
    bo.on("request", (r) => isAccept(r.url()) && !joined && (acceptedEarly = true));
    await strip.getByRole("link", { name: "Play" }).click();
    const res = await accepted;
    if (res.status() !== 200) fail(`accept answered ${res.status()}`);
    if (acceptedEarly) fail("the invite was accepted before Bo's socket joined the room");
    await bo.waitForURL(new RegExp(`/r/${code}$`), { timeout: 15000 });
    await bo.getByText(/Waiting for Ada/).waitFor({ timeout: 15000 });

    // Ada's lobby: Bo moved from the invites into the players.
    await ada.locator("#players-h + ul").getByText("Bo").waitFor({ timeout: 15000 });
    if (await invited.count()) fail("Bo still shows as invited after joining");
    await shot(ada, "6-lobby-joined");

    await race(ada, bo, code, browser);

    // Mid-game: a seated player invites another friend from the room code in the header.
    await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Classic/ }).click();
    await ada.getByRole("button", { name: "Start game" }).click();
    const codeButton = ada.getByRole("button", { name: /Tap to invite friends/ });
    await ada.locator("#players-h").waitFor({ state: "detached", timeout: 15000 }); // left the lobby
    await codeButton.click();
    const gameSheet = ada.getByRole("dialog", { name: "Invite friends" });
    await gameSheet.getByText("They'll join in from the next round.").waitFor();
    await gameSheet.getByRole("checkbox", { name: /Cy/ }).click();
    await shot(ada, "8-midgame-sheet");
    await gameSheet.getByRole("button", { name: "Invite" }).click();
    await ada.getByText("Invited 1 friend").waitFor({ timeout: 15000 });
    await cy.goto(BASE);
    await cy.getByRole("region", { name: "Invites" }).getByText("Ada invited you").waitFor({ timeout: 15000 });
    const cyRoom = await cy.getByRole("region", { name: "Invites" }).getByRole("link", { name: "Play" }).getAttribute("href");
    if (!cyRoom.startsWith(`/r/${code}?invite=`)) fail(`Cy's invite points at ${cyRoom}, not room ${code}`);

    // The invite is gone from Bo's Home.
    await bo.goto(BASE);
    await bo.getByRole("button", { name: "Create a room" }).waitFor();
    await bo.waitForTimeout(1000);
    if (await bo.getByRole("region", { name: "Invites" }).count()) fail("an accepted invite still shows on Home");

    // An invite into a room that has ended (and was wiped): say so, never make or join a blank room.
    let ended;
    do ended = Array.from({ length: 4 }, () => "BCDFGHJKLMNPQRSTVWXZ"[Math.floor(Math.random() * 20)]).join("");
    while ((await (await fetch(`${BASE}/api/rooms/${ended}`)).json()).exists);
    let acceptCalls = 0;
    bo.on("request", (r) => r.url().includes("/accept") && acceptCalls++);
    await bo.goto(`${BASE}/r/${ended}?invite=${randomBytes(10).toString("hex")}`);
    await bo.getByText("This room has ended").waitFor({ timeout: 15000 });
    await bo.getByRole("link", { name: "Home" }).waitFor();
    await shot(bo, "7-ended");
    if (acceptCalls) fail("accepted an invite into a room that has ended");
    if ((await (await fetch(`${BASE}/api/rooms/${ended}`)).json()).exists) fail("opening an ended invite created the room");

    if (errors.length) fail(`page errors: ${errors.join("; ")}`);
    console.log("ok: play with friends");
  } catch (e) {
    // Leave a picture of every page for the failure.
    if (SHOTS) for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: `${SHOTS}/invites-fail-${i}.png` }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}

/** A race in the lobby both are in; ends back in that lobby. */
async function race(ada, bo, code, browser) {
  // 1 min in the room; the test Worker's TEST_TIME_SCALE runs the clock faster.
  await ada.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: /Race/ }).click();
  await ada.getByRole("radiogroup", { name: "Race time" }).getByRole("radio", { name: "1 min" }).click();
  // Bo's summary shows the length the room actually took.
  const summary = bo.locator("dl");
  await summary.getByText("Race", { exact: true }).waitFor({ timeout: 10000 });
  await summary.getByText("1 min", { exact: true }).waitFor({ timeout: 10000 });
  if (await ada.getByRole("heading", { name: "Rounds" }).count()) fail("race settings still show rounds");
  await shot(ada, "9-race-lobby");
  await shot(bo, "9-race-lobby-guest");

  // The TV stage follows along.
  const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await tv.goto(`${BASE}/stage/${code}`);
  await tv.getByText(code).first().waitFor({ timeout: 15000 });

  await ada.getByRole("button", { name: "Start race" }).click();
  const guess = (p) => p.getByRole("textbox", { name: "Your guess" });
  await guess(ada).waitFor({ timeout: 15000 });
  await guess(bo).waitFor({ timeout: 15000 });
  const board = (p) => p.getByRole("img").first().getAttribute("aria-label");
  const first = await board(ada);
  if (!first || first !== (await board(bo))) fail(`different first boards: ${first} / ${await board(bo)}`);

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
  await shot(bo, "10-racing");
  await shot(ada, "10-racing-host");
  await tv.getByRole("heading", { name: "Race!" }).waitFor({ timeout: 5000 });
  await tv.getByRole("list", { name: "Race results" }).getByText("Bo").waitFor();
  if (SHOTS) await tv.screenshot({ path: `${SHOTS}/invites-10-tv-race.png` });

  // Time's up: Bo is first on both phones.
  for (const [p, top] of [
    [ada, "Bo"],
    [bo, "You"],
  ]) {
    await p.getByRole("heading", { name: "Time's up!" }).waitFor({ timeout: 60000 / TIME_SCALE + 10000 });
    const row = p.getByRole("list", { name: "Race results" }).getByRole("listitem").first();
    const text = await row.innerText();
    if (!text.startsWith("1") || !text.includes(top)) fail(`results don't rank Bo first: ${text.replace(/\s+/g, " ")}`);
  }
  await shot(bo, "11-race-results");
  await shot(ada, "11-race-results-host");
  await tv.close();

  await ada.getByRole("button", { name: "Play again" }).click();
  await ada.locator("#players-h").waitFor({ timeout: 10000 });
  await bo.getByText(/Waiting for Ada/).waitFor({ timeout: 10000 });
  console.log("ok: race");
}
