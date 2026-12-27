// The bodies the Solo routes take (@initle/core's Solo requests), entries trimmed.
import {
  ENTRY_MAX_LENGTH,
  EntryText,
  ROUND_LENGTHS_MS,
  SECOND_MS,
  type SoloEntryRequest as SoloEntryBody,
  type SoloReportRequest as SoloReportBody,
  type SoloRevealRequest as SoloRevealBody,
  type SoloStartRequest as SoloStartBody,
} from "@initle/core";
import { z } from "zod";

/** Room for the longest initials a game is ever signed with: a token of 4 initials has about 150 characters. */
const TOKEN_MAX_LENGTH = 512;
/** More names than anyone finds in the longest game: the entry rate limit allows 60 a minute. */
const FOUND_NAMES_MAX = 300;

/** Room for a receipt of the longest entry, each of its characters as 4 bytes of UTF-8. */
const RECEIPT_MAX_LENGTH = 1024;

const Token = z.string().min(1).max(TOKEN_MAX_LENGTH);
const Receipt = z.string().min(1).max(RECEIPT_MAX_LENGTH);
const FoundNameIds = z.array(z.number().int().positive()).max(FOUND_NAMES_MAX);

export const SoloStartRequest = z.strictObject({ durationMs: z.literal(ROUND_LENGTHS_MS) }) satisfies z.ZodType<SoloStartBody>;
export const SoloEntryRequest = z.strictObject({ token: Token, text: EntryText, foundNameIds: FoundNameIds }) satisfies z.ZodType<SoloEntryBody>;
export const SoloRevealRequest = z.strictObject({ token: Token, foundNameIds: FoundNameIds }) satisfies z.ZodType<SoloRevealBody>;
export const SoloReportRequest = z.strictObject({ token: Token, receipt: Receipt }) satisfies z.ZodType<SoloReportBody>;

export const SOLO_START_INVALID = { other: "Bad request.", fields: { durationMs: `Pick ${ROUND_LENGTHS_MS.map((ms) => ms / SECOND_MS).join(", ")} seconds.` } };
export const SOLO_ENTRY_INVALID = { other: "Bad request.", fields: { text: `Type a name of up to ${ENTRY_MAX_LENGTH} characters.` } };
export const SOLO_REQUEST_INVALID = { other: "Bad request." };
