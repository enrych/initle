// The suites' `test`: Playwright's, plus devices on their own client IPs, review screenshots and the stand-ins.
import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { GUIDE_SEEN_KEY } from "../../apps/web/src/shared/game/first-game-guide";
import { CLIENT_IP_HEADER, newClientIp } from "./api";
import { GOOGLE_PHOTO_ORIGIN, startGoogle, type GoogleStub } from "./stubs/google";
import { startPostHog, type PostHogStub } from "./stubs/posthog";
import { startPush, type PushStub } from "./stubs/push";

/** Stand-in ports of the project's Worker (playwright.config.ts). */
export type StubPorts = { google?: number; posthog?: number; deadPush?: number };
export type TestOptions = { stubPorts: StubPorts };

/**
 * `hasSeenGuide`: whether the device has seen the guide before a first game (#327). Its suites set false; every other
 * device has, so the guide never covers the screen a test plays on.
 */
export type DeviceOptions = BrowserContextOptions & { clientIp?: string; hasSeenGuide?: boolean };
export type NewContext = (options?: DeviceOptions) => Promise<BrowserContext>;

type Fixtures = {
  /** A new browser context: a device on its own client IP (`clientIp` to pick it). Closed after the test. */
  newContext: NewContext;
  /** With SHOTS=1, a screenshot for review, attached to the report (after `settleMs` of animations); with
   * SHOTS_DIR=<dir>, also saved there as <name>.png. */
  shot: (page: Page, name: string, settleMs?: number) => Promise<void>;
  posthog: PostHogStub;
  google: GoogleStub;
  push: PushStub;
};

export const test = base.extend<TestOptions & Fixtures>({
  stubPorts: [{}, { option: true }],

  newContext: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async ({ clientIp = newClientIp(), hasSeenGuide = true, ...options } = {}) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      if (hasSeenGuide) await markGuideSeen(context);
      await routeAsDevice(context, clientIp);
      await stubWebFonts(context);
      await stubGooglePhotos(context);
      return context;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },

  shot: async ({}, use, testInfo) => {
    await use(async (page, name, settleMs = 0) => {
      const dir = process.env.SHOTS_DIR;
      if (!process.env.SHOTS && !dir) return;
      if (settleMs) await page.waitForTimeout(settleMs);
      const png = await page.screenshot();
      if (dir) writeFileSync(`${dir}/${name}.png`, png);
      if (process.env.SHOTS) await testInfo.attach(name, { body: png, contentType: "image/png" });
    });
  },

  posthog: async ({ stubPorts }, use) => {
    const { stub, stop } = await startPostHog(stubPorts.posthog);
    await use(stub);
    await stop();
  },

  google: async ({ stubPorts }, use) => {
    const { stub, stop } = await startGoogle(stubPorts.google);
    await use(stub);
    await stop();
  },

  push: async ({}, use) => {
    const { stub, stop } = await startPush();
    await use(stub);
    await stop();
  },
});

/** The app's own /api requests carry the device's client IP. Only those: on cross-origin requests the extra header
 * would fail CORS. */
async function markGuideSeen(context: BrowserContext) {
  await context.addInitScript((key) => localStorage.setItem(key, "true"), GUIDE_SEEN_KEY);
}

async function routeAsDevice(context: BrowserContext, clientIp: string) {
  await context.route(
    (url) => url.pathname.startsWith("/api/") && (url.hostname === "localhost" || url.hostname === "127.0.0.1"),
    (route) => route.continue({ headers: { ...route.request().headers(), [CLIENT_IP_HEADER]: clientIp } }),
  );
}

/** Google Fonts answer empty: the suites never wait on a real CDN, and layout doesn't depend on it. */
async function stubWebFonts(context: BrowserContext) {
  await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
}

/** A 1×1 PNG. */
const PHOTO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Google's photo host answers every photo with one small picture: a signed-in player's avatar never waits on the real host. */
async function stubGooglePhotos(context: BrowserContext) {
  await context.route(
    (url) => url.origin === GOOGLE_PHOTO_ORIGIN,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: PHOTO }),
  );
}

export { expect };
