import { HOUR_MS, MINUTE_MS, SECOND_MS } from "@initle/core/client";

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** "2 min" (or "8 s" for the test-only lengths). */
export function formatRaceLength(ms: number): string {
  return ms >= MINUTE_MS ? `${Math.round(ms / MINUTE_MS)} min` : `${Math.round(ms / SECOND_MS)} s`;
}

/** "16s": a whole number of seconds. */
export function formatSeconds(ms: number): string {
  return `${Math.round(ms / SECOND_MS)}s`;
}

/** "1:05": minutes and seconds, rounded up to the second. */
export function formatClock(ms: number): string {
  const seconds = Math.ceil(ms / SECOND_MS);
  return `${Math.floor(seconds / 60)}:${twoDigits(seconds % 60)}`;
}

/** "3:04:05": hours, minutes and seconds, rounded down. */
export function formatCountdown(ms: number): string {
  const hours = Math.floor(ms / HOUR_MS);
  const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
  const seconds = Math.floor((ms % MINUTE_MS) / SECOND_MS);
  return `${hours}:${twoDigits(minutes)}:${twoDigits(seconds)}`;
}
