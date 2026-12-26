import { IDLE_TTL_PAUSED_MS } from "@initle/core/client";
import { store } from "../../shared/storage/storage";

export const LAST_ROOM_KEY = "initle:lastRoom";

type LastRoom = { code: string; at: number };

export function rememberLastRoom(code: string): void {
  store.set(LAST_ROOM_KEY, { code, at: Date.now() });
}

export function forgetLastRoom(): void {
  store.remove(LAST_ROOM_KEY);
}

/** The room this device was last in, while a paused game there could still be kept by the server. */
export function findRecentRoom(now = Date.now()): string | null {
  const last = store.get<LastRoom | null>(LAST_ROOM_KEY, null);
  if (!last || now - last.at > IDLE_TTL_PAUSED_MS) return null;
  return last.code;
}
