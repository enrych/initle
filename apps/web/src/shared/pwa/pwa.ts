// Initle as an installable app (a PWA): installs from the browser on Android, iPhone, Mac, Windows and Chromebook.
import { Platform } from "@initle/core/client";
import { createExternalStore, useExternalStore } from "../storage/external-store";

/** Chrome, Edge and Samsung Internet fire this when the site can be installed. */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const installEvent = createExternalStore<InstallEvent | null>(null);

export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** For the server's analytics (is_installed_app): sent as a header on /api requests. */
export const platform = (): Platform => (isStandalone() ? Platform.INSTALLED_APP : Platform.WEB);
// iPadOS reports itself as a Mac; touch points tell them apart.
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isMacSafari = () => /Macintosh/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);

/** At startup: keeps the browser's install prompt for our own button, and registers the service worker. */
export function registerApp() {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep it for our own "Install the app" button.
    e.preventDefault();
    installEvent.set(e as InstallEvent);
  });
  window.addEventListener("appinstalled", () => installEvent.set(null));
  // Not in development: a service worker would serve stale files while you edit.
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    // The site works without it, just not offline.
    window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
}

function manualSteps(): string[] {
  if (isIos()) return ["Open Initle in Safari.", "Tap the Share button (the square with an arrow).", 'Tap "Add to Home Screen", then "Add".'];
  if (isMacSafari()) return ["In Safari's menu bar, open File (or tap the Share button).", 'Choose "Add to Dock".'];
  return [];
}

/**
 * `available`: show an install button. `prompt()` opens the browser's own install dialog and resolves
 * true if it did; false means the browser has none (iPhone, Mac Safari), so show `steps` instead.
 */
export function useInstall() {
  const event = useExternalStore(installEvent);
  const steps = manualSteps();
  return {
    available: !isStandalone() && (event !== null || steps.length > 0),
    steps,
    prompt: () => promptInstall(),
  };
}

async function promptInstall(): Promise<boolean> {
  const event = installEvent.get();
  if (!event) return false;
  await event.prompt();
  if ((await event.userChoice).outcome === "accepted") installEvent.set(null);
  return true;
}
