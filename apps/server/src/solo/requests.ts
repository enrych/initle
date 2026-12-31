// The bodies the Solo routes take (@initle/core's Solo requests), entries trimmed.
import {
  EntryReceiptText,
  EntryText,
  LettersInput,
  PICKABLE_LETTERS,
  ROUND_LENGTHS_MS,
  SECOND_MS,
  type SoloEndRequest as SoloEndBody,
  type SoloEntryRequest as SoloEntryBody,
  type SoloReportRequest as SoloReportBody,
  type SoloRevealRequest as SoloRevealBody,
  type SoloStartRequest as SoloStartBody,
} from "@initle/core";
import { z } from "zod";

/** Room for the longest initials a game is ever signed with: a token of 4 initials has about 150 characters. */
const TOKEN_MAX_LENGTH = 512;
/** More entities than anyone names in the longest game: the entry rate limit allows 60 a minute. */
const FOUND_ENTITIES_MAX = 300;

const Token = z.string().min(1).max(TOKEN_MAX_LENGTH);
const FoundEntityIds = z.array(z.number().int().positive()).max(FOUND_ENTITIES_MAX);

export const SoloStartRequest = z.strictObject({ durationMs: z.literal(ROUND_LENGTHS_MS), letters: LettersInput }) satisfies z.ZodType<SoloStartBody>;
export const SoloEntryRequest = z.strictObject({ token: Token, text: EntryText, foundEntityIds: FoundEntityIds }) satisfies z.ZodType<SoloEntryBody>;
export const SoloEndRequest = z.strictObject({ token: Token }) satisfies z.ZodType<SoloEndBody>;
export const SoloRevealRequest = z.strictObject({ token: Token, foundEntityIds: FoundEntityIds }) satisfies z.ZodType<SoloRevealBody>;
export const SoloReportRequest = z.strictObject({ token: Token, receipt: EntryReceiptText }) satisfies z.ZodType<SoloReportBody>;

export const SOLO_START_INVALID = {
  other: "Bad request.",
  fields: {
    durationMs: `Pick ${ROUND_LENGTHS_MS.map((ms) => ms / SECOND_MS).join(", ")} seconds.`,
    letters: `Pick from ${PICKABLE_LETTERS.min} to ${PICKABLE_LETTERS.max} letters, the fewest no more than the most.`,
  },
};
