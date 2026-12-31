import type { PendingSignIn } from "@initle/core/client";
import { useState } from "react";
import { Avatar } from "../../shared/ui/Avatar";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Button, Modal, Spinner } from "../../shared/ui/ui";
import { type SignedIn, cancelGoogle, confirmGoogle } from "./auth";

const friendCount = (n: number) => (n === 1 ? "1 friend moves" : `${n} friends move`);

/**
 * Back from Google into an account that already has a player, while this device's guest has progress: the player
 * chooses. Merge and sign in brings the guest's friends along; Cancel (or closing) stays a guest with nothing saved.
 */
export function MergeConfirm({ pending, onSignedIn, onCancelled }: { pending: PendingSignIn; onSignedIn: (google: SignedIn) => void; onCancelled: () => void }) {
  const [busy, setBusy] = useState(false);
  const { account, friends } = pending;
  const merge = async () => {
    setBusy(true);
    try {
      onSignedIn(await confirmGoogle());
    } catch (e) {
      toast(errorMessage(e), "bad");
      onCancelled();
    }
  };
  const cancel = () => {
    if (busy) return;
    cancelGoogle().catch(() => {});
    onCancelled();
  };
  return (
    <Modal open onClose={cancel} title="Merge this device?">
      <div className="space-y-4 text-center">
        <p className="text-sm font-bold text-muted">You're signing in to</p>
        <div className="flex items-center justify-center gap-3">
          <Avatar name={account.name} photoUrl={account.photoUrl} className="size-10 text-base" />
          <div className="text-left">
            <p className="font-display text-xl">{account.name}</p>
            <p className="text-sm font-bold text-muted">{account.streak > 0 ? `🔥 ${account.streak}-day streak` : "No streak right now"}</p>
          </div>
        </div>
        <p className="text-sm">
          The guest progress on this device will be merged: {friendCount(friends)} into {account.name}, and this device's guest games and streak are discarded.
        </p>
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={busy} onClick={() => void merge()}>
            {busy ? <Spinner /> : "Merge and sign in"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
