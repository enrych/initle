// The bodies and paths the Daily's routes take (@initle/core's Daily requests), entries trimmed.
import {
  FRIEND_CODE_RE,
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
/** A day in a path or a link, written in plain digits. */
const DayDigits = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(Day);

/** GET /api/daily/games/:day. */
export const DailyGamePath = z.strictObject({ day: DayDigits });
/** A shared result: GET /api/daily/result-images/:day/:code, and a friend link naming the Daily (/f/:code?daily=:day). */
export const SharedResultPath = z.strictObject({ day: DayDigits, code: z.string().regex(FRIEND_CODE_RE) });

