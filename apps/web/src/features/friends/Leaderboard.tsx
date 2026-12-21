import { CONFIG, type FriendRow } from "@initle/core/client";
import { cn } from "../../shared/ui/cn";
import { rankFriends, resultLabel } from "./social";

export function LeaderboardRow({ rank, avatar, name, me, right, sub }: { rank?: number; avatar: string; name: string; me?: boolean; right: string; sub?: string }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-2xl border-[3px] border-outline px-3 py-2", me ? "bg-set text-outline" : "bg-surface-2")}>
      {rank !== undefined && <span className="w-6 text-center font-display text-lg">{rank}</span>}
      <span className="text-2xl" aria-hidden>
        {avatar}
      </span>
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

/** Today's Daily among me and my friends. Used on the Friends page and under the Daily result. */
export function FriendsToday({ rows, limit }: { rows: FriendRow[]; limit?: number }) {
  const ranked = rankFriends(rows);
  const shown = limit ? ranked.slice(0, limit) : ranked;
  return (
    <ol className="space-y-2">
      {shown.map((row, i) => (
        <LeaderboardRow
          key={row.id}
          rank={row.today?.done ? i + 1 : undefined}
          avatar={row.avatar}
          name={row.name}
          me={row.me}
          right={resultLabel(row.today, CONFIG.STAGES)}
          sub={row.streak > 0 ? `🔥 ${row.streak}-day streak` : undefined}
        />
      ))}
    </ol>
  );
}
