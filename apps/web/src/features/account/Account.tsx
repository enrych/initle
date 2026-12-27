import { type AccountStatus, type Avatar as PlayerAvatar, emojiAvatar } from "@initle/core/client";
import { useState } from "react";
import { PROVIDERS, deleteAccount, isCancel, isSignedIn, signOut, startGoogle, useAccount } from "./auth";
import { getIdentity } from "../../shared/player/identity";
import { disablePush, enablePush, pushAvailable, usePushState, type PushState } from "../notifications/push";
import { cachedMe, savePlayerSettings, useCachedMe } from "../../shared/player/player";
import { Avatar } from "../../shared/ui/Avatar";
import { cn } from "../../shared/ui/cn";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Button, Modal, Spinner, Toggle } from "../../shared/ui/ui";
import { UnblockSteps } from "../notifications/UnblockSteps";
import { FeedbackSheet } from "../feedback/FeedbackSheet";
import type { ScreenContext } from "../feedback/feedback";

/** Google's "G", as its brand guidelines ask for on sign-in buttons. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5 shrink-0" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const PUSH_PURPOSE = "Friends' invites, and a nudge before your streak ends";

const PUSH_NOTE: Record<PushState, string> = {
  on: PUSH_PURPOSE,
  off: PUSH_PURPOSE,
  "needs-install": "Add Initle to your Home Screen to get notifications",
  blocked: "Blocked on this browser",
  unsupported: "Not available on this browser",
};

/** This player as shown in the corner: the saved profile once there is one, else this device's identity. */
function useShownPlayer(): { name: string; avatar: PlayerAvatar } {
  const me = useCachedMe();
  if (me) return me;
  const identity = getIdentity();
  return { name: identity.name, avatar: emojiAvatar(identity.avatar) };
}

/** "Google", or "Google and …": how this account signs in. */
function providerNames(providers: (keyof typeof PROVIDERS)[]): string {
  return providers.map((p) => PROVIDERS[p].label).join(" and ");
}

/** Notifications on/off for this browser; once on, the streak reminder on/off for the player. */
function NotifyRow() {
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  const [reminders, setReminders] = useState(() => cachedMe()?.reminders ?? true);
  const switchReminders = async (on: boolean) => {
    setBusy(true);
    try {
      setReminders((await savePlayerSettings({ reminders: on })).reminders);
    } catch (e) {
      toast(errorMessage(e, "Couldn't save that."), "bad");
    } finally {
      setBusy(false);
    }
  };
  const switchNotifications = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        if (!(await enablePush()) && Notification.permission === "granted") toast("Couldn't turn on notifications.", "bad");
      } else await disablePush();
    } catch (e) {
      toast(errorMessage(e, "Couldn't turn on notifications."), "bad");
    } finally {
      setBusy(false);
    }
  };
  // The server can't send pushes: nothing to turn on, on any browser.
  if (!pushAvailable()) return null;
  return (
    <div className="border-t-[3px] border-outline/40 pt-2 text-left">
      <Toggle label="Notifications" description={PUSH_NOTE[state]} checked={state === "on"} disabled={busy || (state !== "on" && state !== "off")} onChange={(on) => void switchNotifications(on)} />
      {state === "on" && (
        <Toggle
          label="Streak reminders"
          description="A few hours before midnight, if you haven't played the Daily"
          checked={reminders}
          disabled={busy}
          onChange={(on) => void switchReminders(on)}
        />
      )}
      {state === "blocked" && <UnblockSteps className="pb-2" />}
    </div>
  );
}

/**
 * Sign-in options and, once signed in, who you are and Sign out. Send feedback swaps this sheet for its own, sent with
 * `screen`: the Daily on screen, if any.
 */
export function AccountSheet({ open, onClose, screen }: { open: boolean; onClose: () => void; screen?: ScreenContext }) {
  const account = useAccount();
  const signedIn = isSignedIn(account);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const closeFeedback = () => {
    setFeedbackOpen(false);
    onClose();
  };
  return (
    <>
      <Modal open={open && !feedbackOpen} onClose={onClose} title={signedIn ? "Your account" : "Save your progress"}>
        <div className="space-y-4 text-center">
          <WhoYouAre />
          {!account ? <Spinner /> : signedIn ? <SignedIn account={account} onClose={onClose} /> : <SignInOptions account={account} />}
          <NotifyRow />
          <div className="border-t-[3px] border-outline/40 pt-2">
            <Button variant="secondary" size="sm" className="w-full" onClick={() => setFeedbackOpen(true)}>
              Send feedback
            </Button>
          </div>
          <DeleteRow signedIn={signedIn} />
        </div>
      </Modal>
      <FeedbackSheet open={open && feedbackOpen} onClose={closeFeedback} screen={screen} />
    </>
  );
}

function WhoYouAre() {
  const me = useCachedMe();
  const player = useShownPlayer();
  return (
    <div className="flex items-center justify-center gap-3">
      <Avatar avatar={player.avatar} className="size-10 text-4xl" />
      <div className="text-left">
        <p className="font-display text-xl">{player.name}</p>
        {me && <p className="text-sm font-bold text-muted">Friend code {me.id}</p>}
      </div>
    </div>
  );
}

/** `run`'s action is busy until it settles; a failure (but a cancelled sign-in) says why. */
function useBusyAction() {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      if (!isCancel(e)) toast(errorMessage(e), "bad");
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function SignedIn({ account, onClose }: { account: AccountStatus; onClose: () => void }) {
  const { busy, run } = useBusyAction();
  const signOutAndReload = async () => {
    await signOut();
    toast("Signed out", "good");
    onClose();
    location.reload();
  };
  return (
    <>
      <p className="text-sm font-bold text-muted">
        ✓ Signed in with {providerNames(account.providers)}. Your scores, streak and friends are saved, and you can sign in on any device.
      </p>
      <Button variant="secondary" className="w-full" disabled={busy} onClick={() => run(signOutAndReload)}>
        {busy ? <Spinner /> : "Sign out"}
      </Button>
      <PhotoRow />
    </>
  );
}

/** Whether everyone sees this player's Google photo or their emoji. The switch moves once the server has saved it. */
function PhotoRow() {
  const me = useCachedMe();
  const { busy, run } = useBusyAction();
  if (!me) return null;
  const savePhotoChoice = (showPhoto: boolean) =>
    run(async () => {
      await savePlayerSettings({ showPhoto });
    });
  return (
    <div className="border-t-[3px] border-outline/40 pt-2 text-left">
      <Toggle
        label="Use my Google photo"
        description="As your avatar, for everyone. Off shows your emoji."
        checked={me.showPhoto}
        disabled={busy}
        onChange={(showPhoto) => void savePhotoChoice(showPhoto)}
      />
    </div>
  );
}

function SignInOptions({ account }: { account: AccountStatus }) {
  const { busy, run } = useBusyAction();
  if (account.available.length === 0) return <p className="text-sm text-muted">Signing in isn't available right now.</p>;
  return (
    <>
      <p className="text-sm text-muted">Keep your scores, streak and friends, and pick up on any phone or computer. Already played somewhere else? Sign in to switch to that player.</p>
      {account.available.includes("google") && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(startGoogle)}
          className="flex h-12 w-full items-center justify-center gap-3 rounded-2xl border-[3px] border-outline bg-white px-4 font-extrabold text-[#1f1f1f] transition hover:-translate-y-0.5 disabled:opacity-60"
        >
          {busy ? <Spinner /> : <GoogleMark />}
          Continue with Google
        </button>
      )}
      <p className="text-xs text-muted">
        Once you're signed in, your Google photo is your avatar, and a switch in this sheet turns it back into your emoji. We never show your Google name or email. Your friends
        from this device move into your account.
      </p>
    </>
  );
}

/** "Delete my account", behind a confirmation that says what goes and that it can't be undone. */
function DeleteRow({ signedIn }: { signedIn: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming)
    return (
      <div className="border-t-[3px] border-outline/40 pt-2">
        <Button variant="ghost" size="sm" className="w-full" onClick={() => setConfirming(true)}>
          Delete my account
        </Button>
      </div>
    );
  const remove = async () => {
    setBusy(true);
    try {
      await deleteAccount();
      location.replace("/");
    } catch (e) {
      toast(errorMessage(e, "Couldn't delete your account. Try again."), "bad");
      setBusy(false);
    }
  };
  return (
    <div ref={(el) => el?.scrollIntoView({ block: "nearest" })} role="alertdialog" aria-label="Delete your account?" className="space-y-3 rounded-2xl border-[3px] border-bad p-4 text-left">
      <p className="font-display text-lg">Delete your account?</p>
      <p className="text-sm">This deletes, from our server and this device:</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        <li>your nickname, avatar and friend code</li>
        <li>your friends list (you leave your friends' lists too)</li>
        <li>your Daily games with the names you found, your streaks, and your place on the leaderboards</li>
        <li>your room invites and invite notifications</li>
        {signedIn && <li>your Google sign-in, on every device</li>}
      </ul>
      <p className="text-sm font-bold">This can't be undone. You'll start again as a new guest.</p>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" className="flex-1" disabled={busy} onClick={() => setConfirming(false)}>
          Keep it
        </Button>
        <Button variant="danger" size="sm" className="flex-1" disabled={busy} onClick={() => void remove()}>
          {busy ? <Spinner /> : "Delete forever"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Your avatar in the corner of the main screens. Opens the account sheet.
 * `compact` drops the "Sign in" text for crowded headers; a dot still shows whether you're signed in. `screen`: as
 * AccountSheet's.
 */
export function AccountButton({ className, compact, screen }: { className?: string; compact?: boolean; screen?: ScreenContext }) {
  const [open, setOpen] = useState(false);
  const account = useAccount();
  const signedIn = isSignedIn(account);
  const { avatar } = useShownPlayer();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={signedIn ? "Your account" : "Sign in"}
        className={cn(
          "relative flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl border-[3px] border-outline bg-surface-2 font-extrabold transition hover:-translate-y-0.5",
          compact ? "w-11 justify-center" : "pl-1.5 pr-2.5",
          className,
        )}
      >
        <Avatar avatar={avatar} className="size-7 text-2xl leading-none" />
        {!signedIn && !compact && <span className="text-sm">Sign in</span>}
        {(signedIn || compact) && <span className={cn("absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full border-2 border-outline", signedIn ? "bg-good" : "bg-primary")} aria-hidden />}
      </button>
      <AccountSheet open={open} onClose={() => setOpen(false)} screen={screen} />
    </>
  );
}

/**
 * Home's version: a slim line under the name and avatar (which already are "you"), so the big logo stays clean.
 * Guests are told signing in takes their scores to other devices (the server keeps them either way); once signed in
 * it confirms how.
 */
export function AccountLine() {
  const [open, setOpen] = useState(false);
  const account = useAccount();
  if (!account) return null;
  const signedIn = isSignedIn(account);
  if (!signedIn && account.available.length === 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-1">
      <p className="text-sm font-bold text-muted">
        {signedIn ? `✓ Saved with ${providerNames(account.providers)}` : "Guest · sign in to play on any device"}
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={signedIn ? "Your account" : "Sign in"}
        className="shrink-0 whitespace-nowrap rounded-xl border-[3px] border-outline bg-surface-2 px-3 py-1.5 text-sm font-extrabold transition hover:-translate-y-0.5"
      >
        {signedIn ? "Account" : "Sign in"}
      </button>
      <AccountSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
