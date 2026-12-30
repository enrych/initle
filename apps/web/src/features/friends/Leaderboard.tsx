import type { FriendRow } from "@initle/core/client";
import { Avatar } from "../../shared/ui/Avatar";
import { cn } from "../../shared/ui/cn";
import { rankFriendsToday, todayLabel } from "./social";

export function LeaderboardRow({ rank, photoUrl, name, me, right, sub }: { rank?: number; photoUrl: string | null; name: string; me?: boolean; right: string; sub?: string }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-2xl border-[3px] border-outline px-3 py-2", me ? "bg-primary text-outline" : "bg-surface-2")}>
      {rank !== undefined && <span className="w-6 text-center font-display text-lg">{rank}</span>}
      <Avatar name={name} photoUrl={photoUrl} className="size-8 text-sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-extrabold">
          {name}
          {me && " (you)"}
        </span>
        {sub && <span className={cn("block text-xs", me ? "opacity-70" : "text-muted")}>{sub}</span>}
      </span>
      <span className="font-display text-xl">{right}</span>
    </li>
  );
}

/** Today's Daily among me and my friends, ranked: on the Friends page and under the Daily's result. */
export function FriendsToday({ rows, limit }: { rows: FriendRow[]; limit?: number }) {
  const ranked = rankFriendsToday(rows).slice(0, limit);
  return (
    <ol className="space-y-2" aria-label="Today with friends">
      {ranked.map((row, i) => (
        <LeaderboardRow
          key={row.id}
          rank={row.today === null ? undefined : i + 1}
          photoUrl={row.photoUrl}
          name={row.name}
          me={row.me}
          right={todayLabel(row.today)}
          sub={row.streak > 0 ? `🔥 ${row.streak}-day streak` : undefined}
        />
      ))}
    </ol>
  );
}
