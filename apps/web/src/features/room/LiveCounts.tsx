import type { RoundsView } from "@initle/core/client";
import { cn } from "../../shared/ui/cn";
import { useOnStage } from "../../shared/ui/screenSize";
import { RoomAvatar } from "./Players";

/** How many names each player of the round has found so far: counts only, never the names. */
export function LiveCounts({ view }: { view: RoundsView }) {
  const onStage = useOnStage();
  const playerIds = view.round?.playerIds ?? [];
  const players = view.players.filter((player) => playerIds.includes(player.id));
  return (
    <ul aria-label="Names found so far" className={cn("flex flex-wrap", onStage ? "justify-center gap-8" : "gap-2")}>
      {players.map((player) => (
        <li key={player.id} aria-label={`${player.name}: ${player.foundCount}`} className="relative flex flex-col items-center gap-1">
          <RoomAvatar player={player} size={onStage ? "xl" : "sm"} dim={!player.connected} />
          <span
            className={cn(
              "absolute -right-1.5 -bottom-1.5 min-w-6 rounded-full border-2 border-outline px-1 text-center font-display tabular-nums",
              player.id === view.me ? "bg-primary text-outline" : "bg-surface-2",
              onStage ? "min-w-12 text-3xl" : "text-xs",
            )}
            aria-hidden
          >
            {player.foundCount}
          </span>
          {onStage && <span className="text-2xl font-semibold">{player.name}</span>}
        </li>
      ))}
    </ul>
  );
}
