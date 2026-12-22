// The suites' `test`: Playwright's, plus devices on their own client IPs, review screenshots and the stand-ins.
import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { CLIENT_IP_HEADER, newClientIp } from "./api";
import { startGoogle, type GoogleStub } from "./stubs/google";
import { startPostHog, type PostHogStub } from "./stubs/posthog";
import { startPush, type PushStub } from "./stubs/push";

/** Stand-in ports of the project's Worker (playwright.config.ts). */
export type StubPorts = { google?: number; posthog?: number; push?: number; deadPush?: number };
export type TestOptions = { stubPorts: StubPorts };

export type DeviceOptions = BrowserContextOptions & { clientIp?: string };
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
    await use(async ({ clientIp = newClientIp(), ...options } = {}) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      await routeAsDevice(context, clientIp);
      await stubWebFonts(context);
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

  push: async ({ stubPorts }, use) => {
    const { stub, stop } = await startPush(stubPorts.push);
    await use(stub);
    await stop();
  },
});

/** The app's own /api requests carry the device's client IP. Only those: on cross-origin requests the extra header
 * would fail CORS. */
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

export { expect };
