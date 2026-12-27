import { EntryReportKind, type EntryReport, type IndexedName } from "@initle/core/client";
import { type ReactNode, useState } from "react";
import { cn } from "../ui/cn";
import { errorMessage } from "../ui/errorMessage";
import { toast } from "../ui/Toasts";

type Props = {
  /** The names the player found. */
  found: IndexedName[];
  /** What the player typed that didn't count, as typed. */
  notCounted: string[];
  /** The best-known names the player didn't find. */
  missed: IndexedName[];
  /** Sends one report to the game's review queue; rejects when it couldn't be sent. */
  onReport: (report: EntryReport) => Promise<void>;
};

/**
 * A finished game's lists: the player's names, their entries that didn't count, and the famous names they missed.
 * Reports are made here and nowhere else: "Shouldn't count" on a name, "Should count" on an entry.
 */
export function RevealLists({ found, notCounted, missed, onReport }: Props) {
  return (
    <div className="space-y-4">
      <RevealList title="Your names">
        {found.length === 0 && <p className="text-sm font-bold text-muted">None this time.</p>}
        {found.map((name) => (
          <RevealRow key={name.nameId} text={name.name}>
            <ReportButton label="Shouldn't count" onReport={() => onReport({ kind: EntryReportKind.SHOULD_NOT_COUNT, text: name.name })} />
          </RevealRow>
        ))}
      </RevealList>
      <NotCountedList notCounted={notCounted} onReport={onReport} />
      <MissedList missed={missed} />
    </div>
  );
}

/** "Didn't count": the player's entries that didn't, each with Should count. Nothing when there are none. */
export function NotCountedList({ notCounted, onReport }: Pick<Props, "notCounted" | "onReport">) {
  if (notCounted.length === 0) return null;
  return (
    <RevealList title="Didn't count">
      {notCounted.map((text) => (
        <RevealRow key={text} text={text} className="text-muted">
          <ReportButton label="Should count" onReport={() => onReport({ kind: EntryReportKind.SHOULD_COUNT, text })} />
        </RevealRow>
      ))}
    </RevealList>
  );
}

/** "Famous ones you missed". Nothing when there are none. */
export function MissedList({ missed }: Pick<Props, "missed">) {
  if (missed.length === 0) return null;
  return (
    <RevealList title="Famous ones you missed">
      {missed.map((name) => (
        <RevealRow key={name.nameId} text={name.name} />
      ))}
    </RevealList>
  );
}

export function RevealList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1">
      <h2 className="font-display text-xl">{title}</h2>
      <ul className="space-y-1">{children}</ul>
    </section>
  );
}

export function RevealRow({ text, className, children }: { text: string; className?: string; children?: ReactNode }) {
  return (
    <li className="flex min-h-10 items-center justify-between gap-3 rounded-xl bg-bg-deep px-3 py-1.5 text-sm">
      <span className={cn("truncate font-bold", className)}>{text}</span>
      {children}
    </li>
  );
}

type ReportStatus = "open" | "sending" | "reported";

export function ReportButton({ label, onReport }: { label: string; onReport: () => Promise<void> }) {
  const [status, setStatus] = useState<ReportStatus>("open");
  const report = async () => {
    setStatus("sending");
    try {
      await onReport();
      setStatus("reported");
    } catch (e) {
      toast(errorMessage(e, "Couldn't send that report. Try again."), "bad");
      setStatus("open");
    }
  };
  return (
    <button type="button" onClick={() => void report()} disabled={status !== "open"} className="shrink-0 text-xs font-extrabold text-muted underline-offset-4 enabled:underline enabled:hover:text-ink">
      {status === "reported" ? "Reported" : label}
    </button>
  );
}
