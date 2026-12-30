import { FEEDBACK_CONTACT_MAX, FEEDBACK_KINDS, FEEDBACK_MESSAGE_MAX, FEEDBACK_NOT_SENT, FeedbackKind } from "@initle/core/client";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { ROUTES } from "../../shared/routing/routes";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Button, Modal, Segmented, Spinner } from "../../shared/ui/ui";
import { type FeedbackInput, KIND_LABELS, type ScreenContext, sendFeedback } from "./feedback";

const EMPTY: FeedbackInput = { kind: FeedbackKind.BUG, message: "", contact: "", website: "" };
const KIND_BY_LABEL = new Map(FEEDBACK_KINDS.map((kind) => [KIND_LABELS[kind], kind]));
const PLACEHOLDERS: Record<FeedbackKind, string> = {
  bug: "What happened, and what did you expect?",
  idea: "What would make Initle better?",
  other: "What's on your mind?",
};

/**
 * "Send feedback": a Bug, Idea or Other, a message and an optional contact. Closes once sent; a failed send keeps what was written so it can be sent again. `screen`: the room or
 * Daily on screen, sent along with it.
 */
export function FeedbackSheet({ open, onClose, screen = {} }: { open: boolean; onClose: () => void; screen?: ScreenContext }) {
  return (
    <Modal open={open} onClose={onClose} title="Send feedback">
      <FeedbackForm screen={screen} onSent={onClose} />
    </Modal>
  );
}

function FeedbackForm({ screen, onSent }: { screen: ScreenContext; onSent: () => void }) {
  const [input, setInput] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const change = (patch: Partial<FeedbackInput>) => setInput((current) => ({ ...current, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await sendFeedback(input, screen);
      toast("Thanks! We read every message.", "good");
      onSent();
    } catch (err) {
      toast(errorMessage(err, FEEDBACK_NOT_SENT), "bad");
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 text-left">
      <Segmented label="Kind of feedback" value={KIND_LABELS[input.kind]} options={Object.values(KIND_LABELS)} onChange={(label) => change({ kind: KIND_BY_LABEL.get(label)! })} disabled={busy} />
      <textarea
        value={input.message}
        onChange={(e) => change({ message: e.target.value })}
        placeholder={PLACEHOLDERS[input.kind]}
        aria-label="Your message"
        maxLength={FEEDBACK_MESSAGE_MAX}
        rows={5}
        required
        className="block w-full resize-none rounded-2xl field px-4 py-3"
      />
      <p className="-mt-2 text-right text-xs text-muted" aria-live="polite">
        {input.message.length} / {FEEDBACK_MESSAGE_MAX.toLocaleString("en")}
      </p>
      <input
        value={input.contact}
        onChange={(e) => change({ contact: e.target.value })}
        placeholder="Email or handle, if you'd like a reply (optional)"
        aria-label="Your contact (optional)"
        maxLength={FEEDBACK_CONTACT_MAX}
        autoComplete="email"
        className="h-12 w-full rounded-2xl field px-4"
      />
      <HoneypotField value={input.website} onChange={(website) => change({ website })} />
      <p className="text-xs text-muted">
        Sent with it: the page you're on, the app version and your device type (such as iOS, Safari).{" "}
        <Link to={ROUTES.privacy} className="underline">
          Privacy
        </Link>
      </p>
      <Button type="submit" className="w-full" disabled={busy || !input.message.trim()}>
        {busy ? <Spinner /> : "Send"}
      </Button>
    </form>
  );
}

/** A field people never see or reach, named to tempt form-filling bots: anything in it marks the sender as one. */
function HoneypotField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div aria-hidden className="sr-only">
      <label>
        Website
        <input name="website" value={value} onChange={(e) => onChange(e.target.value)} tabIndex={-1} autoComplete="off" />
      </label>
    </div>
  );
}
