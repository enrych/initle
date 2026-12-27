import type { RoundsView } from "@initle/core/client";
import { motion } from "motion/react";
import { cn } from "../../shared/ui/cn";
import { useOnStage } from "../../shared/ui/screenSize";
import { RoomAvatar } from "./Players";

const PODIUM_ORDER = [1, 0, 2];
const MEDAL_BG = ["bg-[#ffd54a]", "bg-[#c9d1e8]", "bg-[#e3a06b]"];
const PODIUM_PLACES = 3;

type Finished = Pick<RoundsView, "players" | "standings">;

/** The game's leaderboard: the top three on the podium, everyone else in rows under it. */
export function Leaderboard({ view }: { view: Finished }) {
  return (
    <div className="space-y-4">
      <Podium view={view} />
      <StandingRows view={view} />
    </div>
  );
}

function Podium({ view }: { view: Finished }) {
  const onStage = useOnStage();
  const byId = new Map(view.players.map((player) => [player.id, player]));
  const top = (view.standings ?? []).slice(0, PODIUM_PLACES);
  const heights = onStage ? ["h-56", "h-40", "h-32"] : ["h-32", "h-24", "h-20"];
  return (
    <div className="flex items-end justify-center gap-3" aria-label="Podium">
      {PODIUM_ORDER.filter((place) => top[place]).map((place) => {
        const standing = top[place]!;
        const player = byId.get(standing.id);
        if (!player) return null;
        return (
          <motion.div
            key={standing.id}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.4 + (2 - place) * 0.5, type: "spring" }}
            className="flex w-28 flex-col items-center gap-2"
          >
            <RoomAvatar player={player} size={onStage ? "xl" : "lg"} />
            <span className={cn("max-w-full truncate font-semibold", onStage && "text-2xl")}>{player.name}</span>
            <span className={cn("font-display font-bold text-muted tabular-nums", onStage && "text-xl")}>{standing.score}</span>
            <div
              className={cn("flex w-full items-start justify-center rounded-t-2xl border-[3px] border-b-0 border-outline pt-2 font-display text-4xl text-outline", heights[place], MEDAL_BG[place])}
              aria-label={`Rank ${standing.rank}`}
            >
              {standing.rank}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

function StandingRows({ view }: { view: Finished }) {
  const onStage = useOnStage();
  const rest = (view.standings ?? []).slice(PODIUM_PLACES);
  if (rest.length === 0) return null;
  return (
    <ol className="space-y-1">
      {rest.map((standing) => {
        const player = view.players.find((seat) => seat.id === standing.id);
        if (!player) return null;
        return (
          <li key={standing.id} className={cn("flex items-center gap-3 rounded-xl px-3 py-2 text-muted", onStage && "text-2xl")}>
            <span className="w-6 text-center font-bold">{standing.rank}</span>
            <RoomAvatar player={player} size="sm" />
            <span className="flex-1">{player.name}</span>
            <span className="tabular-nums">{standing.score}</span>
          </li>
        );
      })}
    </ol>
  );
}
