import type { RoundsView } from "@initle/core/client";
import { motion } from "motion/react";
import { RevealList, RevealNameChip } from "../../shared/play/RevealLists";
import { cn } from "../../shared/ui/cn";
import { useOnStage } from "../../shared/ui/screenSize";
import { RoomAvatar } from "./Players";

type Revealed = Pick<RoundsView, "players" | "me"> & { reveal: NonNullable<RoundsView["reveal"]> };

/** Every name found in the round: who found it and what it scored each of them. Rarest first, so the names only one player found lead. */
export function RoundNames({ view }: { view: Revealed }) {
  const onStage = useOnStage();
  const names = [...view.reveal.names].sort((a, b) => b.points - a.points);
  const byId = new Map(view.players.map((player) => [player.id, player]));
  return (
    <RevealList title="Names found">
      {names.length === 0 && <p className="text-sm font-bold text-muted">Nobody found a name this time.</p>}
      {names.map((name) => (
        <RevealNameChip
          key={name.entityId}
          name={name}
          className={cn(onStage && "text-2xl", view.me !== null && name.finderIds.includes(view.me) && "text-primary")}
          badge={
            <span className="flex shrink-0 items-center gap-2 pr-1">
              <span className="flex -space-x-2">
                {name.finderIds.flatMap((finderId) => {
                  const finder = byId.get(finderId);
                  return finder ? [<RoomAvatar key={finderId} player={finder} size={onStage ? "md" : "sm"} />] : [];
                })}
              </span>
              <span className={cn("rounded-lg border-2 border-outline bg-good px-1.5 font-display text-outline tabular-nums", onStage ? "text-2xl" : "text-sm")}>+{name.points}</span>
            </span>
          }
        />
      ))}
    </RevealList>
  );
}

/** The game's scores so far, best first, with what each player of the round scored in it. */
export function RoundStandings({ view }: { view: Revealed }) {
  const onStage = useOnStage();
  const players = [...view.players].sort((a, b) => b.score - a.score);
  return (
    <ol aria-label="Scores" className="space-y-1.5">
      {players.map((player) => {
        const roundPoints = view.reveal.pointsByPlayer[player.id];
        return (
          <motion.li layout key={player.id} className={cn("panel-sm flex items-center gap-3 px-3 py-2", player.id === view.me && "ring-4 ring-cream/70", onStage && "py-4")}>
            <RoomAvatar player={player} size={onStage ? "lg" : "sm"} dim={!player.connected} />
            <span className={cn("flex-1 truncate font-semibold", onStage && "text-2xl")}>{player.name}</span>
            {roundPoints !== undefined && <span className={cn("font-display text-good tabular-nums", onStage ? "text-2xl" : "text-sm")}>+{roundPoints}</span>}
            <span className={cn("w-14 text-right font-display tabular-nums", onStage ? "text-4xl" : "text-2xl")}>{player.score}</span>
          </motion.li>
        );
      })}
    </ol>
  );
}

/** The famous names nobody in the room found, for the big screen. */
export function NobodyFound({ view }: { view: Revealed }) {
  if (view.reveal.misses.length === 0) return null;
  return (
    <RevealList title="Famous ones nobody found">
      {view.reveal.misses.map((name) => (
        <RevealNameChip key={name.entityId} name={name} className="text-2xl" />
      ))}
    </RevealList>
  );
}
