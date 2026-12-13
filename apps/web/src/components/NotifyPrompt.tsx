import { useState } from "react";
import { enablePush, pushState, useNotifyPrompt } from "../lib/push";
import { useInstall } from "../lib/pwa";
import { toast } from "./Toasts";
import { Button, Modal, Spinner } from "./ui";

/**
 * Asks once for invite notifications. Put it where they first make sense ("Play with friends", adding a
 * friend). On an iPhone that hasn't added Initle to the Home Screen it explains how instead.
 */
export function NotifyPrompt() {
  const { show, dismiss } = useNotifyPrompt();
  const { steps } = useInstall();
  const [busy, setBusy] = useState(false);
  const install = pushState() === "needs-install";

  const allow = async () => {
    setBusy(true);
    try {
      if (await enablePush()) toast("Invite notifications on", "good");
    } catch (e) {
      toast((e as Error).message || "Couldn't turn on notifications.", "bad");
    } finally {
      setBusy(false);
      dismiss();
    }
  };

  return (
    <Modal open={show} onClose={dismiss} title="Invites">
      <div className="space-y-4 text-center">
        <p className="text-5xl" aria-hidden>
          🔔
        </p>
        {install ? (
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
        ) : (
          <>
            <p className="font-extrabold">Get a buzz when friends invite you to play</p>
            <div className="flex gap-3">
              <Button variant="secondary" className="flex-1" disabled={busy} onClick={dismiss}>
                Not now
              </Button>
              <Button className="flex-1" disabled={busy} onClick={allow}>
                {busy ? <Spinner /> : "Allow"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
