import { type FriendRow } from "@initle/core/client";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn";
import { lastSeenLabel, social } from "../lib/social";
import { errorMessage } from "./errorMessage";
import { toast } from "./Toasts";
import { Button, Spinner } from "./ui";

/** Most recently active first, then by name. */
export function sortByRecentlySeen(friends: FriendRow[]): FriendRow[] {
  return friends.sort((a, b) => b.lastSeen - a.lastSeen || a.name.localeCompare(b.name));
}

/**
 * My friends, most recently active first, each with a tick box. Used by /play ("Start room") and the
 * lobby's invite sheet. `exclude`: friend codes already in the room or invited. Once `max` are ticked the
 * rest grey out (a room's places count open invites too).
 */
export function FriendPicker({
  exclude = [],
  max,
  initial = [],
  onConfirm,
  confirmLabel,
}: {
  exclude?: string[];
  max: number;
  initial?: string[];
  onConfirm: (ids: string[]) => Promise<unknown>;
  confirmLabel: string;
}) {
  const [rows, setRows] = useState<FriendRow[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [now] = useState(Date.now);

  useEffect(() => {
    social
      .friends()
      .then(({ players }) => {
        const friends = players.filter((p) => !p.me);
        setRows(sortByRecentlySeen(friends));
        setPicked(initial.filter((id) => friends.some((f) => f.id === id)).slice(0, max));
      })
      .catch((e) => {
        setRows([]);
        toast(errorMessage(e), "bad");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once; `initial` only seeds the ticks
  }, []);

  if (!rows)
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-7 w-7" />
      </div>
    );
  if (rows.length === 0)
    return (
      <p className="text-muted">
        No friends yet.{" "}
        <Link to="/friends" className="font-extrabold text-ink underline underline-offset-4">
          Add some
        </Link>{" "}
        and you can invite them here.
      </p>
    );

  const shown = rows.filter((r) => !exclude.includes(r.id));
  const full = picked.length >= max;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : full ? p : [...p, id]));

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm(picked);
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {shown.length < rows.length && <p className="text-sm font-bold text-muted">{shown.length === 0 ? "All your friends are already here or invited." : `${rows.length - shown.length} already here or invited.`}</p>}
      {max <= 0 && shown.length > 0 && <p className="text-sm font-bold text-muted">The room is full.</p>}
      <ul className="space-y-2">
        {shown.map((f) => {
          const on = picked.includes(f.id);
          const off = !on && full;
          return (
            <li key={f.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={f.name}
                disabled={off}
                onClick={() => toggle(f.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border-[3px] border-outline px-3 py-2 text-left transition",
                  on ? "bg-set text-outline" : "bg-surface-2",
                  off && "opacity-40",
                )}
              >
                <span className="text-2xl" aria-hidden>
                  {f.avatar}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-extrabold">{f.name}</span>
                  <span className={cn("block text-xs", on ? "opacity-70" : "text-muted")}>{lastSeenLabel(f.lastSeen, now) || "not seen lately"}</span>
                </span>
                <span
                  className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[3px] border-outline font-black", on ? "bg-good text-outline" : "bg-bg-deep")}
                  aria-hidden
                >
                  {on ? "✓" : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length > 0 && (
        <Button size="lg" className="w-full" disabled={busy || picked.length === 0} onClick={confirm}>
          {busy ? <Spinner /> : confirmLabel}
        </Button>
      )}
    </div>
  );
}
