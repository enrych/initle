// The body POST /api/feedback takes (@initle/core FeedbackRequest), normalised: text trimmed, a blank contact absent.
import { FEEDBACK_CONTACT_MAX, FEEDBACK_KINDS, FEEDBACK_MESSAGE_MAX, type FeedbackRequest as FeedbackBody, ROOM_CODE_RE } from "@initle/core";
import { z } from "zod";

const PAGE_MAX = 200;
const APP_VERSION_MAX = 40;
/** Generous for a form field nobody sees: it only has to be read to be checked. */
const HONEYPOT_MAX = 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const blankToAbsent = (text: string | undefined) => (text?.trim() ? text.trim() : undefined);

export const FeedbackRequest = z
  .object({
    kind: z.enum(FEEDBACK_KINDS),
    message: z.string().trim().min(1).max(FEEDBACK_MESSAGE_MAX),
    contact: z.string().optional().transform(blankToAbsent).pipe(z.string().max(FEEDBACK_CONTACT_MAX).optional()),
    page: z.string().max(PAGE_MAX).startsWith("/"),
    appVersion: z.string().trim().min(1).max(APP_VERSION_MAX),
    roomCode: z.string().regex(ROOM_CODE_RE).optional(),
    dailyDate: z.string().regex(DATE_RE).optional(),
    website: z.string().max(HONEYPOT_MAX).optional(),
  })
  .strict() satisfies z.ZodType<FeedbackBody, unknown>;
export type FeedbackRequest = z.infer<typeof FeedbackRequest>;

export const FEEDBACK_INVALID = {
  other: "Bad request.",
  fields: {
    kind: "Pick Bug, Idea or Other.",
    message: `Write a message of up to ${FEEDBACK_MESSAGE_MAX.toLocaleString("en")} characters.`,
    contact: `Keep your contact to ${FEEDBACK_CONTACT_MAX} characters.`,
  },
};
