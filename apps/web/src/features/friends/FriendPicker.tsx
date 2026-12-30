import { type FriendRow } from "@initle/core/client";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Avatar } from "../../shared/ui/Avatar";
import { cn } from "../../shared/ui/cn";
import { lastSeenLabel, social } from "./social";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Button, Spinner } from "../../shared/ui/ui";

/** Most recently active first, then by name. */
export function sortByRecentlySeen(friends: FriendRow[]): FriendRow[] {
  return friends.sort((a, b) => b.lastSeen - a.lastSeen || a.name.localeCompare(b.name));
}

type FriendPickerProps = {
  exclude?: string[];
  max: number;
  initial?: string[];
  onConfirm: (ids: string[]) => Promise<unknown>;
  confirmLabel: string;
};

/**
 * My friends, most recently active first, each with a tick box. Used by /play ("Start room") and the
 * lobby's invite sheet. `exclude`: friend codes already in the room or invited. Once `max` are ticked the
 * rest grey out (a room's places count open invites too).
 */
export function FriendPicker({ exclude = [], max, initial = [], onConfirm, confirmLabel }: FriendPickerProps) {
  const { rows, picked, setPicked } = useFriendsToPick(initial, max);
  const [busy, setBusy] = useState(false);
  const [now] = useState(Date.now);

  if (!rows)
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-7 w-7" />
      </div>
    );
  if (rows.length === 0) return <NoFriendsYet />;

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
        {shown.map((f) => (
          <FriendChoice key={f.id} friend={f} on={picked.includes(f.id)} full={full} now={now} onToggle={() => toggle(f.id)} />
        ))}
      </ul>
      {shown.length > 0 && (
        <Button size="lg" className="w-full" disabled={busy || picked.length === 0} onClick={confirm}>
          {busy ? <Spinner /> : confirmLabel}
        </Button>
      )}
    </div>
  );
}

/** My friends (null while loading), and the ticked ones: seeded once from `initial`, at most `max`. */
function useFriendsToPick(initial: string[], max: number) {
  const [rows, setRows] = useState<FriendRow[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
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
  return { rows, picked, setPicked };
}

function NoFriendsYet() {
  return (
    <p className="text-muted">
      No friends yet.{" "}
      <Link to="/friends" className="font-extrabold text-ink underline underline-offset-4">
        Add some
      </Link>{" "}
      and you can invite them here.
    </p>
  );
}

/** A friend's tick box: greyed out when it's off and the room is full. */
function FriendChoice({ friend: f, on, full, now, onToggle }: { friend: FriendRow; on: boolean; full: boolean; now: number; onToggle: () => void }) {
  const off = !on && full;
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        aria-label={f.name}
        disabled={off}
        onClick={onToggle}
        className={cn("flex w-full items-center gap-3 rounded-2xl border-[3px] border-outline px-3 py-2 text-left transition", on ? "bg-primary text-outline" : "bg-surface-2", off && "opacity-40")}
      >
        <Avatar name={f.name} photoUrl={f.photoUrl} className="size-8 text-sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-extrabold">{f.name}</span>
          <span className={cn("block text-xs", on ? "opacity-70" : "text-muted")}>{lastSeenLabel(f.lastSeen, now) || "not seen lately"}</span>
        </span>
        <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[3px] border-outline font-black", on ? "bg-good text-outline" : "bg-bg-deep")} aria-hidden>
          {on ? "✓" : ""}
        </span>
      </button>
    </li>
  );
}
