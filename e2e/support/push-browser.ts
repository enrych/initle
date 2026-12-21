// A browser profile that can subscribe to Web Push: a persistent (non-incognito) profile in the full browser, with
// notifications allowed for the app.
import type { BrowserType, Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE } from "./devices";

/**
 * Opens the app's Daily in a fresh profile of `channel`, once its service worker is ready. Playwright's Chromium
 * subscribes at its own push service, which the Worker doesn't accept (only real ones): subscribing needs "chrome".
 */
export async function openPushProfile(chromium: BrowserType, baseURL: string, channel: "chrome" | "chromium") {
  const profile = mkdtempSync(join(tmpdir(), "initle-push-"));
  const context = await chromium.launchPersistentContext(profile, { channel, viewport: PHONE.viewport });
  await context.grantPermissions(["notifications"], { origin: baseURL });
  const page: Page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${baseURL}/daily`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const close = async () => {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  };
  return { context, page, close };
}
