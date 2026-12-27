// IANA time zones: a player's zone decides their "today" and when their streak reminder goes out. Only names from
// this runtime's own list are stored, so the hourly reminder job (which walks the same list) finds every player.
import { localDay, ZONE_HEADER } from "@initle/core";
import { calendarNow } from "./calendar";

const MAX_ZONE_LENGTH = 64;
/** Fixed offsets Intl leaves out of its list: Etc/GMT-14 … Etc/GMT+12. */
const FIXED_OFFSET_HOURS = Array.from({ length: 27 }, (_, i) => i - 14);

/** The zone of a player who never named one. */
export const UTC_ZONE = "UTC";

let known: Set<string> | null = null;

/** Every zone this runtime lists (Intl's canonical names), plus UTC and the fixed offsets. */
export function allZones(): Set<string> {
  known ??= new Set([...Intl.supportedValuesOf("timeZone"), UTC_ZONE, ...FIXED_OFFSET_HOURS.map(fixedOffsetZone)]);
  return known;
}

const fixedOffsetZone = (hours: number) => (hours === 0 ? "Etc/GMT" : `Etc/GMT${hours > 0 ? "+" : ""}${hours}`);

/**
 * The zone as stored: a name from allZones, or an alias of one (e.g. "Asia/Calcutta" for "Asia/Kolkata", what some
 * browsers still send) resolved to it. Null for anything else.
 */
export function validZone(zone: unknown): string | null {
  if (typeof zone !== "string" || zone.length === 0 || zone.length > MAX_ZONE_LENGTH) return null;
  if (allZones().has(zone)) return zone;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
    return allZones().has(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/** This request's time zone (validated), or null. */
export const requestZone = (req: Request) => validZone(req.headers.get(ZONE_HEADER));

/** Today's Daily number in `zone`: its local date, within a day of UTC's. No zone: UTC. Computed, never stored. */
export function today(zone?: string | null): number {
  return localDay(zone, calendarNow());
}
