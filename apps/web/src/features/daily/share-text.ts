import type { DailyResult } from "@initle/core/client";
import { spacedInitials } from "../../shared/game/initials";
import { plural } from "../../shared/ui/plural";

/** What a player shares of their Daily: "Initle #N · R P · 14 names" (N, the Daily's number since 1 November 2026). */
export function dailyShareText({ day, initials, found }: Pick<DailyResult, "day" | "initials" | "found">): string {
  return `Initle #${day} · ${spacedInitials(initials)} · ${found.length} ${plural(found.length, "name")}`;
}
