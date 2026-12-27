// The bodies the Daily's routes take (@initle/core's Daily requests), entries trimmed.
import {
  type DailyEntryRequest as DailyEntryBody,
  type DailyReportRequest as DailyReportBody,
  type DailyResultRequest as DailyResultBody,
  EntryReceiptText,
  EntryText,
} from "@initle/core";
import { z } from "zod";

/** Past every Daily for centuries, and inside the dates core's dayDate can write. */
const DAY_MAX = 100_000;

const Day = z.number().int().positive().max(DAY_MAX);

export const DailyEntryRequest = z.strictObject({ day: Day, text: EntryText }) satisfies z.ZodType<DailyEntryBody>;
export const DailyResultRequest = z.strictObject({ day: Day }) satisfies z.ZodType<DailyResultBody>;
export const DailyReportRequest = z.strictObject({ day: Day, receipt: EntryReceiptText }) satisfies z.ZodType<DailyReportBody>;

