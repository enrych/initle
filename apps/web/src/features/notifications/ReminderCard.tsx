import { ReminderCardEvent } from "@initle/core/client";
import { useState } from "react";
import { InstallSteps } from "../../shared/pwa/InstallSteps";
import { useInstall } from "../../shared/pwa/pwa";
import { Button, Card, Spinner } from "../../shared/ui/ui";
import { turnOnPush } from "./NotifyPrompt";
import { reportReminderCard, useReminderCard } from "./reminder-card";

/**
 * After the Daily: turn on reminders to keep the streak going (see useReminderCard for when it shows). On an iPhone or
 * iPad outside the Home Screen, where Apple allows no web push, it shows how to add Initle there instead of a button.
 */
export function ReminderCard() {
  const { show, state, dismiss } = useReminderCard();
  const { steps } = useInstall();
  const [busy, setBusy] = useState(false);
  if (!show) return null;

  const turnOn = async () => {
    setBusy(true);
    const isOn = await turnOnPush();
    setBusy(false);
    if (isOn) reportReminderCard(ReminderCardEvent.TURNED_ON);
  };
  const notNow = () => {
    reportReminderCard(ReminderCardEvent.NOT_NOW);
    dismiss();
  };

  return (
    <Card className="space-y-3">
      <h2 className="font-display text-xl">🔔 Keep your streak going</h2>
      <p className="text-sm font-bold text-muted">Get a reminder before the day ends, on days you haven't played the Daily yet.</p>
      {state === "needs-install" ? (
        <>
          <p className="text-sm font-extrabold">Add Initle to your Home Screen to get reminders:</p>
          <InstallSteps steps={steps} className="text-sm text-muted" />
          <Button variant="secondary" className="w-full" onClick={notNow}>
            Not now
          </Button>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <Button className="w-full" disabled={busy} onClick={() => void turnOn()}>
            {busy ? <Spinner /> : "Turn on reminders"}
          </Button>
          <Button variant="secondary" className="w-full" disabled={busy} onClick={notNow}>
            Not now
          </Button>
        </div>
      )}
    </Card>
  );
}
