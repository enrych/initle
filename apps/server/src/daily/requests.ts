// The bodies the Daily's routes take (@initle/core's Daily requests), entries trimmed.
import {
  type DailyEntryRequest as DailyEntryBody,
  type DailyReportRequest as DailyReportBody,
  type DailyResultRequest as DailyResultBody,
  ENTRY_MAX_LENGTH,
  EntryText,
} from "@initle/core";
import { z } from "zod";
import { RECEIPT_MAX_LENGTH } from "../names/entry-reports";

/** Past every Daily for centuries, and inside the dates core's dayDate can write. */
const DAY_MAX = 100_000;

const Day = z.number().int().positive().max(DAY_MAX);

export const DailyEntryRequest = z.strictObject({ day: Day, text: EntryText }) satisfies z.ZodType<DailyEntryBody>;
export const DailyResultRequest = z.strictObject({ day: Day }) satisfies z.ZodType<DailyResultBody>;
export const DailyReportRequest = z.strictObject({ day: Day, receipt: z.string().min(1).max(RECEIPT_MAX_LENGTH) }) satisfies z.ZodType<DailyReportBody>;

export const DAILY_ENTRY_INVALID = { other: "Bad request.", fields: { text: `Type a name of up to ${ENTRY_MAX_LENGTH} characters.` } };
export const DAILY_REQUEST_INVALID = { other: "Bad request." };
