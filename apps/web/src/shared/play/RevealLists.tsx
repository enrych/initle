import type { FoundByOthers, FoundEntity, NamedEntity } from "@initle/core/client";
import { type ReactNode, useState } from "react";
import { cn } from "../ui/cn";
import { ClassSummary } from "./ClassSummary";
import { EntityDetailsPanel } from "./EntityDetailsPanel";
import { errorMessage } from "../ui/errorMessage";
import { toast } from "../ui/Toasts";
import type { NotCountedEntry } from "./play-session";

/** What a player is told when a report wasn't sent, and nothing more specific is known. */
export const REPORT_NOT_SENT = "Couldn't send that report. Try again.";

/** A reveal page's widest, on a wide screen: room for RevealColumns. */
export const REVEAL_PAGE_WIDTH = "lg:max-w-5xl";

/**
 * A finished game: the result, and beside it on a wide screen (below it on a phone) the names. What comes after the
 * names on a phone sits under the result on a wide screen.
 */
export function RevealColumns({ result, names, afterNames }: { result: ReactNode; names: ReactNode; afterNames?: ReactNode }) {
  return (
    <div className="space-y-4 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4 lg:space-y-0">
      <div className="space-y-4">{result}</div>
      <div className="space-y-4 lg:row-span-2">{names}</div>
      {afterNames && <div className="space-y-4">{afterNames}</div>}
    </div>
  );
}

type Props = {
  found: FoundEntity[];
  notCounted: NotCountedEntry[];
  /** The names other players of the same game found and this one didn't: the Daily's only. */
  othersFound?: FoundByOthers[];
  /** The best-known names the player didn't find. */
  missed: NamedEntity[];
  /** Sends the report an entry's receipt names to the game's review queue; rejects when it wasn't queued. */
  onReport: (receipt: string) => Promise<void>;
};

/**
 * A finished game's lists, as chips so a typical game fits a phone's screen: what kinds of things the player named,
 * their names, the names others found and how many of them did, the famous names they missed, and their entries that
 * didn't count. Reports are made here and nowhere
 * else, from a chip's details: "Shouldn't count" on a name, "Should count" on an entry.
 */
export function RevealLists({ found, notCounted, othersFound = [], missed, onReport }: Props) {
  return (
    <div className="space-y-4">
      <ClassSummary names={found} />
      <RevealList title="Your names">
        {found.length === 0 && <p className="text-sm font-bold text-muted">None this time.</p>}
        {found.map((entry) => (
          <RevealNameChip key={entry.entityId} name={entry}>
            <ReportButton label="Shouldn't count" text={entry.alias} onReport={() => onReport(entry.receipt)} />
          </RevealNameChip>
        ))}
      </RevealList>
      {othersFound.length > 0 && (
        <RevealList title="Others found">
          {othersFound.map((name) => (
            <RevealNameChip key={name.entityId} name={name} badge={<span className="shrink-0 pr-2.5 text-xs font-bold text-muted tabular-nums">found by {name.foundBy}</span>} />
          ))}
        </RevealList>
      )}
      {missed.length > 0 && (
        <RevealList title="Famous ones you missed">
          {missed.map((name) => (
            <RevealNameChip key={name.entityId} name={name} />
          ))}
        </RevealList>
      )}
      {notCounted.length > 0 && (
        <RevealList title="Didn't count">
          {notCounted.map((entry) => (
            <RevealChip key={entry.receipt} text={entry.text} className="text-muted">
              <ReportButton label="Should count" text={entry.text} onReport={() => onReport(entry.receipt)} />
            </RevealChip>
          ))}
        </RevealList>
      )}
    </div>
  );
}

/** A titled list of chips, as many to a line as fit. */
export function RevealList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1.5">
      <h2 className="font-display text-xl">{title}</h2>
      <ul className="flex flex-wrap gap-1.5">{children}</ul>
    </section>
  );
}

type ChipProps = {
  /** The chip's text, its name's look: a bigger one on the big screen, the player's own in their colour. */
  className?: string;
  /** Shown on the chip beside its text, as a room shows who found a name and its points. */
  badge?: ReactNode;
  /** Shown in the chip's details, after what the chip opens to: a report. */
  children?: ReactNode;
};

/**
 * An entity as every reveal lists it: the alias that fits the initials. Tapping it opens its details in place, its
 * label first, read from the server only then.
 */
export function RevealNameChip({ name, className, badge, children }: ChipProps & { name: NamedEntity }) {
  return (
    <RevealChip text={name.alias} className={className} badge={badge}>
      <EntityDetailsPanel entityId={name.entityId} />
      {children}
    </RevealChip>
  );
}

/** A chip that opens in place: closed, its text on one wrapped line; open, a card the list's width with its details. */
function RevealChip({ text, className, badge, children }: ChipProps & { text: string }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <li className={cn("min-w-0 max-w-full bg-bg-deep text-sm", isOpen ? "basis-full rounded-xl px-3 pb-2" : "rounded-full px-1")}>
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={`Details: ${text}`}
          onClick={() => setOpen(!isOpen)}
          className={cn("group flex min-h-10 min-w-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-left font-bold transition-colors hover:bg-white/5 active:bg-white/10", isOpen && "-mx-2.5", className)}
        >
          <span className="truncate underline-offset-4 group-hover:underline">{text}</span>
          <DetailsChevron isOpen={isOpen} />
        </button>
        {badge}
      </div>
      {isOpen && <div className="space-y-1.5">{children}</div>}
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

type ReportStatus = "open" | "sending" | "reported";

/** `text`: the entry it reports, named in its label so a screen reader tells one chip's button from the next. */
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
      className="text-xs font-extrabold text-muted underline-offset-4 enabled:underline enabled:hover:text-ink"
    >
      {shownLabel}
    </button>
  );
}
