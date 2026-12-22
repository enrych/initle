// The screens the suites play on.
import type { BrowserContextOptions } from "@playwright/test";

export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 } };
/** A phone with touch and a retina screen, as the screenshots show it. */
export const TOUCH_PHONE: BrowserContextOptions = { ...PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
/** The stage screen: a TV or laptop. */
export const TV: BrowserContextOptions = { viewport: { width: 1600, height: 900 } };

export const IPHONE_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
