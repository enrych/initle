import { useNow } from "./time";

/** Milliseconds left until a server deadline, corrected by the client/server clock offset. */
export function useCountdown(deadline: number | null, offset: number, intervalMs = 100): number {
  const now = useNow(deadline === null ? null : intervalMs);
  if (deadline === null) return 0;
  return Math.max(0, deadline - (now + offset));
}
