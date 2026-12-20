import { useEffect, useState } from "react";

/** Milliseconds to this device's next local midnight: when the next Daily comes out (#91). Right on DST days too. */
export function msToLocalMidnight(now = Date.now()): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - now;
}

/** msToLocalMidnight, kept current: re-rendered every `everyMs`. */
export function useMidnight(everyMs = 1000): number {
  const [left, setLeft] = useState(() => msToLocalMidnight());
  useEffect(() => {
    const id = setInterval(() => setLeft(msToLocalMidnight()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return left;
}
