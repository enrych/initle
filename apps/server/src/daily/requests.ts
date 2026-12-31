// The bodies and paths the Daily's routes take (@initle/core's Daily requests), entries trimmed.
import {
  type DailyEntryRequest as DailyEntryBody,
  type DailyReportRequest as DailyReportBody,
  EntryReceiptText,
  EntryText,
} from "@initle/core";
import { z } from "zod";

/** Past every Daily for centuries, and inside the dates core's dayDate can write. */
const DAY_MAX = 100_000;

const Day = z.number().int().positive().max(DAY_MAX);

export const DailyEntryRequest = z.strictObject({ day: Day, text: EntryText }) satisfies z.ZodType<DailyEntryBody>;
export const DailyReportRequest = z.strictObject({ day: Day, receipt: EntryReceiptText }) satisfies z.ZodType<DailyReportBody>;
/** GET /api/daily/games/:day: the path's day, written in plain digits. */
export const DailyGamePath = z.strictObject({ day: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(Day) });

