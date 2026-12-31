import type { RoundsView } from "@initle/core/client";

/** "Round 2 of 5". */
export const roundLabel = (round: Pick<NonNullable<RoundsView["round"]>, "index" | "total">): string => `Round ${round.index + 1} of ${round.total}`;
