// Feedback as an email to the owner, through the Email Sending binding FEEDBACK_EMAIL: from FEEDBACK_FROM (an address
// on the onboarded sending domain) to FEEDBACK_TO (a verified destination address). Plain text only, so nothing a
// player writes is ever read as HTML.
import { FEEDBACK_NOT_SENT } from "@initle/core";
import { z } from "zod";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import type { Feedback } from "./feedback";

const SENDER_NAME = "Initle feedback";
/** How much of the message the subject line shows. */
const SUBJECT_PREVIEW_MAX = 60;
const ELLIPSIS = "…";

const isEmailAddress = (text: string) => z.email().safeParse(text).success;

/**
 * Email `feedback` to the owner. A send that fails, or has no recipient, is logged (never the feedback itself) and
 * thrown as a 502: the email is the only record of it, so the player must know to send it again.
 */
export async function emailFeedback(env: Env, feedback: Feedback): Promise<void> {
  if (!env.FEEDBACK_TO) {
    console.error("Feedback not sent: FEEDBACK_TO is not set");
    throw notSent();
  }
  try {
    await env.FEEDBACK_EMAIL.send(buildFeedbackEmail(env.FEEDBACK_FROM, env.FEEDBACK_TO, feedback));
  } catch (e) {
    logFailure("Emailing feedback failed", e);
    throw notSent();
  }
}

const notSent = () => new HttpError(502, FEEDBACK_NOT_SENT);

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
    feedback.roomCode && `Room: ${feedback.roomCode}`,
    feedback.dailyDate && `Daily: ${feedback.dailyDate}`,
    `App version: ${feedback.appVersion}`,
    `Device: ${feedback.os}, ${feedback.browser}`,
  ];
  return `${feedback.message}\n\n--\n${context.filter(Boolean).join("\n")}\n`;
}
