// Browser end-to-end test for invites. So far: turning invite notifications on and off from the account
// sheet saves and removes this browser's push subscription, the page mirrors the player token into
// IndexedDB for the service worker, and a push reaching the service worker shows up in the open page.
// Real delivery can't be tested here (Chromium's push service is Google's); e2e/invites.mjs covers sending.
// The Worker must run with a VAPID key pair (scripts/e2e.sh makes a fresh one per run).
// Push needs a regular (not incognito) profile and the full browser, not the headless shell: hence a
// persistent context and channel "chromium". Playwright's Chromium subscribes at jmt17.google.com, which
// the Worker doesn't accept (only real push services): run with CHROME_PATH set to Google Chrome (fcm.googleapis.com).
// Usage: node e2e/invites-ui.mjs [baseUrl]
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.argv[2] ?? "http://localhost:8787";
const fail = (msg) => {
  console.error(`INVITES UI E2E FAILED: ${msg}`);
  process.exit(1);
};

const profile = mkdtempSync(join(tmpdir(), "initle-push-"));
const ctx = await chromium.launchPersistentContext(profile, {
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chromium" }),
  viewport: { width: 390, height: 844 },
});
try {
  await ctx.grantPermissions(["notifications"], { origin: BASE });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${BASE}/daily`);
  await page.evaluate(() => navigator.serviceWorker.ready);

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
  const toggle = page.getByRole("dialog").getByRole("switch", { name: "Invite notifications" });
  await toggle.waitFor();
  if ((await toggle.getAttribute("aria-checked")) !== "false") fail("notifications start on");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "POST", { timeout: 60000 });
  await toggle.click(); // the browser's first subscribe can take a while (it registers with its push service)
  const res = await saved.catch(() => fail(`no subscription was saved${errors.length ? `: ${errors.join("; ")}` : " (is the browser's push service reachable?)"}`));
  if (res.status() !== 200) fail(`POST /api/push answered ${res.status()}: ${await res.text()}`);
  const endpoint = JSON.parse(res.request().postData()).endpoint;
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Invite notifications"]')?.getAttribute("aria-checked") === "true");

  // Still on after a reload, without saving again (same player, same endpoint).
  let posts = 0;
  page.on("request", (r) => r.url().endsWith("/api/push") && r.method() === "POST" && posts++);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Invite notifications"]')?.getAttribute("aria-checked") === "true", null, { timeout: 10000 });
  if (posts) fail("a reload saved the subscription again");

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

  // Turn it off: the subscription is removed on the server and in the browser.
  const removed = page.waitForResponse((r) => r.url().endsWith("/api/push") && r.request().method() === "DELETE");
  await page.getByRole("dialog").getByRole("switch", { name: "Invite notifications" }).click();
  const del = await removed;
  if (del.status() !== 200 || JSON.parse(del.request().postData()).endpoint !== endpoint) fail("turning off didn't delete the subscription");
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Invite notifications"]')?.getAttribute("aria-checked") === "false");
  if (await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()))) fail("the browser is still subscribed");

  console.log("INVITES UI E2E PASSED");
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
