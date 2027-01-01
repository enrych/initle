// What a player shares of their Daily: a spoiler-free line (a blank tile per initial, how many names and of what
// kinds, the streak; never the initials nor a name: whoever sees it may not have played yet) and their friend link naming the Daily, which previews as an image of the same result.
import { type DailyResult, sharedDailyResultPath, plural } from "@initle/core/client";
import { countNamesByClass } from "../../shared/play/class-counts";
import { classEmoji } from "../../shared/play/entity-class-labels";
import { ROUTES } from "../../shared/routing/routes";

/** An initial, kept hidden, as a blank tile. */
const HIDDEN_TILE_EMOJI = "⬜";
const STREAK_EMOJI = "🔥";

/** "Initle #61 ⬜⬜ · 5 names 🎬🎬👤👤🏆 · 🔥 4" (61, the Daily's number since 1 November 2026). */
export function dailyShareText({ day, initials, found, streak }: Pick<DailyResult, "day" | "initials" | "found" | "streak">): string {
  const tiles = HIDDEN_TILE_EMOJI.repeat([...initials].length);
  const count = `${found.length} ${plural(found.length, "name")}`;
  const classes = classEmojiLine(found);
  const foundPart = classes ? `${count} ${classes}` : count;
  return `Initle #${day} ${tiles} · ${foundPart} · ${STREAK_EMOJI} ${streak}`;
}

/**
 * The link shared with the result: my friend link naming the Daily, so whoever opens it becomes my friend and its
 * preview shows my result. Without my friend code yet (the profile hasn't loaded), the Daily's page.
 */
export function dailyShareUrl(friendCode: string | null, day: number): string {
  return `${location.origin}${friendCode ? sharedDailyResultPath(friendCode, day) : ROUTES.daily}`;
}

/** One emoji per name found, grouped by class, commonest first: "🎬🎬👤". Empty when none. */
function classEmojiLine(found: DailyResult["found"]): string {
  return countNamesByClass(found)
    .map(({ entityClass, count }) => classEmoji(entityClass).repeat(count))
    .join("");
}
