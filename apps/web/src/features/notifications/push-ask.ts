// How often the "never miss a challenge" sheet may ask to turn notifications on. "Not now" isn't forever: it shows at
// most ASK_MAX times, at least ASK_GAP_MS apart.
import { DAY_MS } from "@initle/core/client";
import { store } from "../../shared/storage/storage";

/** { count, lastAt }. Older builds stored `true` (asked once). */
export const ASKED_KEY = "initle:notifyAsked";
export const ASK_MAX = 3;
export const ASK_GAP_MS = 7 * DAY_MS;

type Asked = { count: number; lastAt: number };

export function isAskDue(now = Date.now()): boolean {
  const asked = readAsked(now);
  return asked.count < ASK_MAX && now - asked.lastAt >= ASK_GAP_MS;
}

export function recordAsk(now = Date.now()) {
  store.set(ASKED_KEY, { count: readAsked(now).count + 1, lastAt: now });
}

/** Notifications are on: never ask again. */
export function stopAsking(now = Date.now()) {
  store.set(ASKED_KEY, { count: ASK_MAX, lastAt: now });
}

function readAsked(now: number): Asked {
  const saved = store.get<unknown>(ASKED_KEY, null);
  if (saved === true) {
    // Asked once by an older build, when unknown: count it as now, so the next ask waits a week.
    const asked = { count: 1, lastAt: now };
    store.set(ASKED_KEY, asked);
    return asked;
  }
  const asked = saved as Partial<Asked> | null;
  return typeof asked?.count === "number" && typeof asked.lastAt === "number" ? { count: asked.count, lastAt: asked.lastAt } : { count: 0, lastAt: 0 };
}
