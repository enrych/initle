// IANA time zones (#91): a player's zone decides their "today" and when their streak reminder goes out.
// Only names from this runtime's own list are stored, so the hourly reminder job (which walks the same list) finds
// every player.

let known: Set<string> | null = null;

/** Every zone this runtime lists (Intl's canonical names), plus UTC and the fixed offsets (Etc/GMT-14 … Etc/GMT+12), which it leaves out. */
export function allZones(): Set<string> {
  const fixed = Array.from({ length: 27 }, (_, i) => i - 14).map((h) => (h === 0 ? "Etc/GMT" : `Etc/GMT${h > 0 ? "+" : ""}${h}`));
  known ??= new Set([...Intl.supportedValuesOf("timeZone"), "UTC", ...fixed]);
  return known;
}

/**
 * The zone as stored: a name from allZones, or an alias of one (e.g. "Asia/Calcutta" for "Asia/Kolkata", what some
 * browsers still send) resolved to it. Null for anything else.
 */
export function validZone(zone: unknown): string | null {
  if (typeof zone !== "string" || zone.length === 0 || zone.length > 64) return null;
  if (allZones().has(zone)) return zone;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
    return allZones().has(resolved) ? resolved : null;
  } catch {
    return null;
  }
}
