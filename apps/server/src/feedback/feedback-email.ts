// Feedback as an email to the owner, through the Email Sending binding FEEDBACK_EMAIL: from FEEDBACK_FROM (an address
// on the onboarded sending domain) to FEEDBACK_TO (a verified destination address). Plain text only, so nothing a
// player writes is ever read as HTML.
import { z } from "zod";
import { logFailure } from "../platform/log";
import type { Feedback } from "./feedback";

const SENDER_NAME = "Initle feedback";
/** How much of the message the subject line shows. */
const SUBJECT_PREVIEW_MAX = 60;
const ELLIPSIS = "…";

const isEmailAddress = (text: string) => z.email().safeParse(text).success;

/** Email `feedback` to the owner. A failure is logged, never thrown: the feedback is already saved. */
export async function emailFeedback(env: Env, feedback: Feedback): Promise<void> {
  if (!env.FEEDBACK_TO) return console.warn("Feedback saved but not emailed: FEEDBACK_TO is not set");
  try {
    await env.FEEDBACK_EMAIL.send(buildFeedbackEmail(env.FEEDBACK_FROM, env.FEEDBACK_TO, feedback));
  } catch (e) {
    logFailure("Emailing feedback failed", e);
  }
}

function buildFeedbackEmail(from: string, to: string, feedback: Feedback): EmailMessageBuilder {
  const replyTo = feedback.contact !== null && isEmailAddress(feedback.contact) ? feedback.contact : undefined;
  return { from: { email: from, name: SENDER_NAME }, to, replyTo, subject: buildSubject(feedback), text: buildBody(feedback) };
}

/** "Initle bug: " and the start of the message's first line. */
function buildSubject(feedback: Feedback): string {
  const firstLine = feedback.message.split("\n")[0]!.trim();
  const preview = firstLine.length > SUBJECT_PREVIEW_MAX ? `${firstLine.slice(0, SUBJECT_PREVIEW_MAX).trimEnd()}${ELLIPSIS}` : firstLine;
  return `Initle ${feedback.kind}: ${preview}`;
}

function buildBody(feedback: Feedback): string {
  const context = [
    `Contact: ${feedback.contact ?? "none given"}`,
    `Page: ${feedback.page}`,
    feedback.room_code && `Room: ${feedback.room_code}`,
    feedback.daily_date && `Daily: ${feedback.daily_date}`,
    `App version: ${feedback.app_version}`,
    `Device: ${feedback.os}, ${feedback.browser}`,
  ];
  return `${feedback.message}\n\n--\n${context.filter(Boolean).join("\n")}\n`;
}
