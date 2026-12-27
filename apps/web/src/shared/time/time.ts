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

/**
 * How far the server's clock is ahead of this one, from a request sent at `sentAt` that the server answered with its
 * time `serverNow`: the server's time is taken as halfway through the round trip.
 */
export function clockOffset(sentAt: number, serverNow: number): number {
  const now = Date.now();
  return serverNow + (now - sentAt) / 2 - now;
}

/**
 * How far the server's clock is at least ahead of this one, from an answer stamped `serverNow`: the server's time is
 * taken as when the answer arrived, so a deadline passes here only once it has passed on the server (late by at most
 * the answer's trip). For a game the server ends when asked: asked early, it would end before its clock ran out.
 */
export function clockOffsetNeverAhead(serverNow: number): number {
  return serverNow - Date.now();
}

/**
 * Whether a server deadline has passed (by the same corrected clock), re-rendering once when it does. A hidden page's
 * timers can fire late or not at all, so it checks again whenever the page is shown.
 */
export function useDeadlinePassed(deadline: number, offset: number): boolean {
  const msLeft = () => deadline - (Date.now() + offset);
  const [passed, setPassed] = useState(() => msLeft() <= 0);
  useEffect(() => {
    const checkPassed = () => {
      if (msLeft() <= 0) setPassed(true);
    };
    const timer = setTimeout(() => setPassed(true), Math.max(0, msLeft()));
    document.addEventListener("visibilitychange", checkPassed);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkPassed);
    };
  }, [deadline, offset]);
  return passed;
}

/** Milliseconds to this device's next local midnight: when its next Daily comes out. */
export function msToLocalMidnight(now = Date.now()): number {
  return msToMidnight(browserTimeZone() ?? FALLBACK_ZONE, now);
}

/** msToLocalMidnight, kept current: re-rendered every `everyMs`. */
export function useMidnight(everyMs = 1000): number {
  return msToLocalMidnight(useNow(everyMs));
}
