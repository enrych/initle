import type { View } from "@initle/core/client";
import { useOnStage } from "../../../shared/ui/screenSize";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Avatar, nameOrYou } from "../Players";
import { roundOfTotal } from "../../../shared/ui/ui";
import { cn } from "../../../shared/ui/cn";
import { useRoom } from "../room";

/** Before the new scores count up, the rows hold the previous order. */
const COUNT_UP_DELAY_MS = 900;

/** Standings that start in the previous order and slide into the new one. */
export function Standings({ view }: { view: View }) {
  const onStage = useOnStage();
  const rows = view.standings ?? [];
  const byId = new Map(view.players.map((p) => [p.id, p]));
  const prevOrder = [...rows].sort((a, b) => b.score - b.delta - (a.score - a.delta)).map((r) => r.id);
  const [order, setOrder] = useState(prevOrder);
  const [counted, setCounted] = useState(false);
  useEffect(() => {
    setOrder(prevOrder);
    setCounted(false);
    const t = setTimeout(() => {
      setOrder(rows.map((r) => r.id));
      setCounted(true);
    }, COUNT_UP_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.round?.index, view.phase]);

  return (
    <ol className="space-y-2">
      {order.map((id) => {
        const row = rows.find((r) => r.id === id);
        const p = byId.get(id);
        if (!row || !p) return null;
        const score = counted ? row.score : row.score - row.delta;
        return (
          <motion.li layout transition={{ type: "spring", stiffness: 300, damping: 30 }} key={id} className={cn("panel-sm flex items-center gap-3 px-3 py-2.5", row.rank === 1 && row.score > 0 && "bg-set text-outline", id === view.me && "ring-4 ring-cream/70", onStage && "py-4")}>
            <span className={cn("w-8 text-center font-display text-2xl", onStage && "text-4xl")}>{row.rank === 1 && row.score > 0 ? "👑" : row.rank}</span>
            <Avatar player={p} size={onStage ? "lg" : "md"} dim={!p.connected} />
            <span className={cn("flex-1 truncate font-semibold", onStage && "text-2xl")}>{nameOrYou(p, view.me)}</span>
            {row.delta > 0 && <span className={cn("rounded-lg border-2 border-outline bg-good px-1.5 font-display text-outline", onStage ? "text-2xl" : "text-sm")}>+{row.delta}</span>}
            <span className={cn("w-16 text-right font-display tabular-nums", onStage ? "text-4xl" : "text-2xl")}>{score}</span>
          </motion.li>
        );
      })}
    </ol>
  );
}

export function ScoreboardScreen() {
  const { view } = useRoom();
  const r = view.round!;
  const next = r.index + 2 === r.total ? "Final round next, worth double!" : `${roundOfTotal({ index: r.index + 1, total: r.total })} next`;
  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="text-center text-4xl text-shadow-hard">Leaderboard</h1>
      <Standings view={view} />
      <p className="mt-auto text-center text-muted">{next}</p>
    </div>
  );
}
