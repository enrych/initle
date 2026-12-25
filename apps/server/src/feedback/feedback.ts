// Feedback a player sends from the app (#141): kept in the feedback table, then emailed to the owner. The row is the
// record; an email that fails is logged and the row stays.
import type { FeedbackKind } from "@initle/core";
import type { Device } from "../platform/user-agent";
import { emailFeedback } from "./feedback-email";
import { saveFeedback } from "./feedback-repo";
import type { FeedbackRequest } from "./requests";

/** A feedback row as it is saved: what the player wrote, and the non-personal context it was sent from. */
export type Feedback = {
  player_id: number;
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  page: string;
  app_version: string;
  os: Device["os"];
  browser: Device["browser"];
  room_code: string | null;
  daily_date: string | null;
  created_at: number;
};

/** Only bots fill the form's hidden field: their submissions are dropped, answered as if kept. */
export const isFromBot = (request: FeedbackRequest): boolean => request.website !== undefined && request.website !== "";

/** Store the feedback, then email it to the owner in the background. */
export async function receiveFeedback(env: Env, ctx: ExecutionContext, feedback: Feedback): Promise<void> {
  await saveFeedback(env.DB, feedback);
  ctx.waitUntil(emailFeedback(env, feedback));
}

/** The feedback `playerId` sent in `request`, from the device the request came from. */
export function buildFeedback(playerId: number, request: FeedbackRequest, device: Device): Feedback {
  return {
    player_id: playerId,
    kind: request.kind,
    message: request.message,
    contact: request.contact ?? null,
    page: request.page,
    app_version: request.appVersion,
    os: device.os,
    browser: device.browser,
    room_code: request.roomCode ?? null,
    daily_date: request.dailyDate ?? null,
    created_at: Date.now(),
  };
}
