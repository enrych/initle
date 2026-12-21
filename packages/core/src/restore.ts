import { initialRoom } from "./room-state/initial-room";
import type { Room } from "./types";

/**
 * A room as saved in Durable Object storage, filled in with today's defaults. A room lives across a deploy (until it
 * has been idle for IDLE_TTL_*), so a room saved by the version before may lack a field this version added.
 */
export function restoreRoom(saved: Room, code: string): Room {
  const defaults = initialRoom(code);
  return { ...defaults, ...saved, settings: { ...defaults.settings, ...saved.settings } };
}
