// Feedback a player sends from the app (#141): emailed to the owner while the player waits (#263). The email is the
// only record, so a send that fails is answered as an error and the player sends it again.
import type { FeedbackKind } from "@initle/core";
import type { Device } from "../platform/user-agent";
import type { FeedbackRequest } from "./requests";

/** What the player wrote, and the non-personal context it was sent from. */
export type Feedback = {
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  page: string;
  appVersion: string;
  os: Device["os"];
  browser: Device["browser"];
  roomCode: string | null;
  dailyDate: string | null;
};

/** Only bots fill the form's hidden field: their submissions are dropped, answered as if sent. */
export const isFromBot = (request: FeedbackRequest): boolean => request.website !== undefined && request.website !== "";

/** The feedback sent in `request`, from the device the request came from. */
export function buildFeedback(request: FeedbackRequest, device: Device): Feedback {
  return {
    kind: request.kind,
    message: request.message,
    contact: request.contact ?? null,
    page: request.page,
    appVersion: request.appVersion,
    os: device.os,
    browser: device.browser,
    roomCode: request.roomCode ?? null,
    dailyDate: request.dailyDate ?? null,
  };
}
