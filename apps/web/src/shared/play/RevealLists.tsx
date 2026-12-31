import type { FoundEntity, NamedEntity } from "@initle/core/client";
import { type ReactNode, useState } from "react";
import { cn } from "../ui/cn";
import { ClassSummary } from "./ClassSummary";
import { EntityDetailsPanel } from "./EntityDetailsPanel";
import { errorMessage } from "../ui/errorMessage";
import { toast } from "../ui/Toasts";
import type { NotCountedEntry } from "./play-session";

/** What a player is told when a report wasn't sent, and nothing more specific is known. */
export const REPORT_NOT_SENT = "Couldn't send that report. Try again.";

type Props = {
  found: FoundEntity[];
  notCounted: NotCountedEntry[];
  /** The best-known names the player didn't find. */
  missed: NamedEntity[];
  /** Sends the report an entry's receipt names to the game's review queue; rejects when it wasn't queued. */
  onReport: (receipt: string) => Promise<void>;
};

/**
 * A finished game's lists: what kinds of things the player named, their names, their entries that didn't count, and
 * the famous names they missed. Reports are made here and nowhere else: "Shouldn't count" on a name, "Should count" on
 * an entry.
 */
export function RevealLists({ found, notCounted, missed, onReport }: Props) {
  return (
    <div className="space-y-4">
      <ClassSummary names={found} />
      <RevealList title="Your names">
        {found.length === 0 && <p className="text-sm font-bold text-muted">None this time.</p>}
        {found.map((entry) => (
          <RevealNameRow key={entry.entityId} name={entry}>
            <ReportButton label="Shouldn't count" text={entry.alias} onReport={() => onReport(entry.receipt)} />
          </RevealNameRow>
        ))}
      </RevealList>
      {notCounted.length > 0 && (
        <RevealList title="Didn't count">
          {notCounted.map((entry) => (
            <RevealRow key={entry.receipt} text={entry.text} className="text-muted">
              <ReportButton label="Should count" text={entry.text} onReport={() => onReport(entry.receipt)} />
            </RevealRow>
          ))}
        </RevealList>
      )}
      {missed.length > 0 && (
        <RevealList title="Famous ones you missed">
          {missed.map((name) => (
            <RevealNameRow key={name.entityId} name={name} />
          ))}
        </RevealList>
      )}
    </div>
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

type RowProps = { className?: string; children?: ReactNode };

const ROW_CLASS = "rounded-xl bg-bg-deep px-3 py-1.5 text-sm";
const ROW_LINE_CLASS = "flex min-h-10 items-center justify-between gap-3";

/**
 * An entity as every reveal lists it: the alias that fits the initials. Tapping it opens its details, its label
 * first, read from the server only then.
 */
export function RevealNameRow({ name, className, children }: RowProps & { name: NamedEntity }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <li className={ROW_CLASS}>
      <div className={ROW_LINE_CLASS}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={`Details: ${name.alias}`}
          onClick={() => setOpen(!isOpen)}
          className={cn("group -mx-2 flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left font-bold transition-colors hover:bg-white/5 active:bg-white/10", className)}
        >
          <span className="truncate underline-offset-4 group-hover:underline">{name.alias}</span>
          <DetailsChevron isOpen={isOpen} />
        </button>
        {children}
      </div>
      {isOpen && <EntityDetailsPanel entityId={name.entityId} />}
    </li>
  );
}

function DetailsChevron({ isOpen }: { isOpen: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn("size-[1.1em] shrink-0 text-muted transition-transform group-hover:text-ink", isOpen && "rotate-180")}>
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RevealRow({ text, className, children }: RowProps & { text: string }) {
  return (
    <li className={cn(ROW_CLASS, ROW_LINE_CLASS)}>
      <span className={cn("truncate font-bold", className)}>{text}</span>
      {children}
    </li>
  );
}

type ReportStatus = "open" | "sending" | "reported";

/** `text`: the entry it reports, named in its label so a screen reader tells one row's button from the next. */
function ReportButton({ label, text, onReport }: { label: string; text: string; onReport: () => Promise<void> }) {
  const [status, setStatus] = useState<ReportStatus>("open");
  const report = async () => {
    setStatus("sending");
    try {
      await onReport();
      setStatus("reported");
    } catch (e) {
      toast(errorMessage(e, REPORT_NOT_SENT), "bad");
      setStatus("open");
    }
  };
  const shownLabel = status === "reported" ? "Reported" : label;
  return (
    <button
      type="button"
      onClick={() => void report()}
      disabled={status !== "open"}
      aria-label={`${shownLabel}: ${text}`}
      className="shrink-0 text-xs font-extrabold text-muted underline-offset-4 enabled:underline enabled:hover:text-ink"
    >
      {shownLabel}
    </button>
  );
}
