import { msToMidnight } from "@initle/core/client";
import { useEffect, useState } from "react";

/** Core's fallback for a browser that can't name its zone. */
const FALLBACK_ZONE = "UTC";

/** This browser's IANA time zone, or null when the browser can't tell. */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** The current time, re-rendered every `intervalMs`; null stops the ticking. */
export function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (intervalMs === null) return;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Milliseconds left until a server deadline, corrected by the client/server clock offset. */
export function useCountdown(deadline: number | null, offset: number, intervalMs = 100): number {
  const now = useNow(deadline === null ? null : intervalMs);
  if (deadline === null) return 0;
  return Math.max(0, deadline - (now + offset));
}

/** Milliseconds to this device's next local midnight: when its next Daily comes out. */
export function msToLocalMidnight(now = Date.now()): number {
  return msToMidnight(browserTimeZone() ?? FALLBACK_ZONE, now);
}

/** msToLocalMidnight, kept current: re-rendered every `everyMs`. */
export function useMidnight(everyMs = 1000): number {
  return msToLocalMidnight(useNow(everyMs));
}
