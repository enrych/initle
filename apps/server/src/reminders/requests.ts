// The body POST /api/reminder-card takes (@initle/core ReminderCardRequest).
import { ReminderCardEvent, type ReminderCardRequest as ReminderCardBody } from "@initle/core";
import { z } from "zod";

export const ReminderCardRequest = z.object({ event: z.enum(ReminderCardEvent) }).strict() satisfies z.ZodType<ReminderCardBody, unknown>;
export const REMINDER_CARD_INVALID = { other: "Bad request." };
