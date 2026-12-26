// Sending feedback (#141): what the player wrote, with non-personal context the app fills in.
import type { FeedbackKind, FeedbackRequest } from "@initle/core/client";
import { callWithBody } from "../../shared/api/http";
import { APP_VERSION } from "../../shared/build/app-version";

export const KIND_LABELS: Record<FeedbackKind, string> = { bug: "Bug", idea: "Idea", other: "Other" };

export type FeedbackInput = { kind: FeedbackKind; message: string; contact: string; website: string };
/** What the screen the feedback is sent from shows: its room, or its Daily's date. */
export type ScreenContext = Pick<FeedbackRequest, "roomCode" | "dailyDate">;

/** Send the player's feedback with the page's path (never its query), this build, and the screen's room or Daily. */
export async function sendFeedback(input: FeedbackInput, screen: ScreenContext): Promise<void> {
  const body: FeedbackRequest = { ...input, ...screen, page: location.pathname, appVersion: APP_VERSION };
  await callWithBody<{ ok: true }>("/api/feedback", "POST", body);
}
