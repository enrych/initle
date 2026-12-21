import { useState } from "react";
import { enablePush, pushState, usePushState, useNotifyPrompt } from "./push";
import { useInstall } from "../../shared/pwa/pwa";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { UnblockSteps } from "./UnblockSteps";
import { Button, Modal, Spinner } from "../../shared/ui/ui";

/** "Turn on" anywhere: asks the browser, saves the subscription, says how it went. True if notifications are on. */
export async function turnOnPush(): Promise<boolean> {
  try {
    if (await enablePush()) {
      toast("Invite notifications on", "good");
      return true;
    }
  } catch (e) {
    toast(errorMessage(e, "Couldn't turn on notifications."), "bad");
  }
  return false;
}

/**
 * Asks for invite notifications (up to 3 times, a week apart: see useNotifyPrompt). Put it where they first
 * make sense ("Play with friends", adding a friend, inviting). On an iPhone that hasn't added Initle to the
 * Home Screen it explains how instead; if the browser blocks the ask, it shows how to unblock.
 */
export function NotifyPrompt() {
  const { show, dismiss } = useNotifyPrompt();
  const { steps } = useInstall();
  const [busy, setBusy] = useState(false);
  const state = usePushState();

  const allow = async () => {
    setBusy(true);
    const on = await turnOnPush();
    setBusy(false);
    // Blocked (now, or already without the browser asking): stay open with the way to unblock.
    if (on || pushState() !== "blocked") dismiss();
  };

  const title = state === "needs-install" ? "Invites" : state === "blocked" ? "Notifications blocked" : "Never miss a challenge";
  return (
    <Modal open={show} onClose={dismiss} title={title}>
      <div className="space-y-4 text-center">
        <p className="text-5xl" aria-hidden>
          🔔
        </p>
        {state === "needs-install" ? (
          <>
            <p className="font-extrabold">Add Initle to your Home Screen to get invites</p>
            <ol className="space-y-1 text-left text-sm text-muted">
              {steps.map((s, i) => (
                <li key={s}>
                  {i + 1}. {s}
                </li>
              ))}
            </ol>
            <Button variant="secondary" className="w-full" onClick={dismiss}>
              Got it
            </Button>
          </>
        ) : state === "blocked" ? (
          <>
            <p className="font-extrabold">This browser blocks notifications from Initle.</p>
            <UnblockSteps open className="text-left" />
            <Button variant="secondary" className="w-full" onClick={dismiss}>
              Got it
            </Button>
          </>
        ) : (
          <>
            <p className="font-bold text-muted">
              Turn on notifications and friends can invite you to a game even when Initle is closed. You'll only hear from us when a friend invites you or joins your room.
            </p>
            <div className="flex gap-3">
              <Button variant="secondary" className="flex-1" disabled={busy} onClick={dismiss}>
                Not now
              </Button>
              <Button className="flex-1" disabled={busy} onClick={allow}>
                {busy ? <Spinner /> : "Turn on"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
