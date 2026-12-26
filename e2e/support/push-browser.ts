// A browser profile that can use Web Push: a persistent (non-incognito) profile, with notifications allowed for the
// app, whose push service is the push stand-in.
import type { BrowserContext, BrowserType, Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE } from "./devices";
import { readStored } from "./storage";
import type { Subscription } from "./webpush-receiver";

/** Where the stand-in PushManager keeps the server key it subscribed with; none: not subscribed. */
const SUBSCRIBED_KEY = "e2e:pushSubscribedWith";

/** Opens the app's Friends page in a fresh profile of the suites' browser (`channel`, playwright.config.ts), once its service
 * worker is ready. */
export async function openPushProfile(chromium: BrowserType, baseURL: string, channel: string | undefined) {
  const profile = mkdtempSync(join(tmpdir(), "initle-push-"));
  const context = await chromium.launchPersistentContext(profile, { channel, viewport: PHONE.viewport });
  await context.grantPermissions(["notifications"], { origin: baseURL });
  const page: Page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${baseURL}/friends`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const close = async () => {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  };
  return { context, page, close };
}

/**
 * From the next page load on, the browser's push service is the stand-in: subscribing hands out `subscription` (an
 * endpoint at the stand-in, and the keys the test decrypts with) and keeps it until unsubscribed. A real browser
 * subscribes at its vendor's service (Google's, for Chrome and Chromium), which a test can't reach or read.
 */
export async function useStandInPushService(context: BrowserContext, subscription: Subscription) {
  await context.addInitScript(
    ({ endpoint, keys, storageKey }) => {
      const toBase64url = (key: BufferSource) => btoa(String.fromCharCode(...new Uint8Array(ArrayBuffer.isView(key) ? key.buffer : key))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const current = () =>
        ({
          endpoint,
          expirationTime: null,
          toJSON: () => ({ endpoint, expirationTime: null, keys }),
          unsubscribe: async () => {
            localStorage.removeItem(storageKey);
            return true;
          },
        }) as unknown as PushSubscription;
      PushManager.prototype.subscribe = async (options?: PushSubscriptionOptionsInit) => {
        localStorage.setItem(storageKey, JSON.stringify(toBase64url(options!.applicationServerKey as BufferSource)));
        return current();
      };
      PushManager.prototype.getSubscription = async () => (localStorage.getItem(storageKey) ? current() : null);
    },
    { endpoint: subscription.endpoint, keys: subscription.keys, storageKey: SUBSCRIBED_KEY },
  );
}

/** The server key (VAPID, base64url) the page subscribed with at the stand-in; null when it isn't subscribed. */
export const subscribedServerKey = (page: Page) => readStored<string>(page, SUBSCRIBED_KEY);
