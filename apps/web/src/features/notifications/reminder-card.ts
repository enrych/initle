// The card on the Daily's reveal that asks to turn reminders on: once per device, whatever the answer, and only while
// reminders are off (or need the Home Screen first). Devices from before the card have never shown it, so they get it too.
import { ReminderCardEvent, type ReminderCardRequest } from "@initle/core/client";
import { useEffect, useState } from "react";
import { callWithBody } from "../../shared/api/http";
import { store } from "../../shared/storage/storage";
import { type PushState, usePushState } from "./push";

export const REMINDER_CARD_SEEN_KEY = "initle:reminderCardSeen";
const REMINDER_CARD_PATH = "/api/reminder-card";

/** Opens where it's mounted the first time reminders could be turned on here, and counts as seen as it opens. */
export function useReminderCard(): { show: boolean; state: PushState; dismiss(): void } {
  const state = usePushState();
  const [open, setOpen] = useState(false);
  const canAsk = state === "off" || state === "needs-install";
  useEffect(() => {
    if (open || !canAsk || store.get(REMINDER_CARD_SEEN_KEY, false)) return;
    store.set(REMINDER_CARD_SEEN_KEY, true);
    reportReminderCard(ReminderCardEvent.SHOWN);
    setOpen(true);
  }, [canAsk, open]);
  return { show: open && canAsk, state, dismiss: () => setOpen(false) };
}

/** Tells analytics what became of the card. */
export function reportReminderCard(event: ReminderCardEvent) {
  const body: ReminderCardRequest = { event };
  // Analytics only: a lost event must never trouble the player.
  callWithBody(REMINDER_CARD_PATH, "POST", body).catch(() => {});
}
