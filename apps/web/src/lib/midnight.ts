import { msToMidnight } from "@initle/core/client";
import { browserTimeZone, useNow } from "./time";

/** Core's fallback for a browser that can't name its zone. */
const FALLBACK_ZONE = "UTC";

/** Milliseconds to this device's next local midnight: when its next Daily comes out. */
export function msToLocalMidnight(now = Date.now()): number {
  return msToMidnight(browserTimeZone() ?? FALLBACK_ZONE, now);
}

/** msToLocalMidnight, kept current: re-rendered every `everyMs`. */
export function useMidnight(everyMs = 1000): number {
  return msToLocalMidnight(useNow(everyMs));
}
