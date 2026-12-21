import { motion } from "motion/react";
import { useOnStage } from "../../../shared/ui/screenSize";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { errorMessage } from "../../../shared/ui/errorMessage";
import { Avatar, nameOrYou } from "../Players";
import { toast } from "../../../shared/ui/Toasts";
import { Button, Spinner } from "../../../shared/ui/ui";
import { cn } from "../../../shared/ui/cn";
import { useRoom } from "../room";
import { renderPodiumCard, shareImage } from "../../../shared/share/share";
import { sfx } from "../../../shared/effects/sound";
import { confetti } from "../../../shared/effects/confetti";
import type { View } from "@initle/core/client";
import { BIG_WIN_CONFETTI } from "./celebration";
import { PlayAgain } from "./PlayAgain";

const PODIUM_ORDER = [1, 0, 2];
const MEDAL_BG = ["bg-[#ffd54a]", "bg-[#c9d1e8]", "bg-[#e3a06b]"];

export function Podium({ view }: { view: View }) {
  const onStage = useOnStage();
  const byId = new Map(view.players.map((p) => [p.id, p]));
  const top = (view.standings ?? []).slice(0, 3);
  const order = PODIUM_ORDER.filter((i) => top[i]);
  const heights = onStage ? ["h-56", "h-40", "h-32"] : ["h-32", "h-24", "h-20"];
  return (
    <div className="flex items-end justify-center gap-3">
      {order.map((i) => {
        const row = top[i]!;
        const p = byId.get(row.id);
        if (!p) return null;
        return (
          <motion.div key={row.id} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.4 + (2 - i) * 0.5, type: "spring" }} className="flex w-28 flex-col items-center gap-2">
            <Avatar player={p} size={onStage ? "xl" : "lg"} />
            <span className={cn("max-w-full truncate font-semibold", onStage && "text-2xl")}>{nameOrYou(p, view.me)}</span>
            <span className={cn("font-display font-bold tabular-nums text-muted", onStage && "text-xl")}>{row.score}</span>
            <div className={cn("flex w-full items-start justify-center rounded-t-2xl border-[3px] border-b-0 border-outline pt-2 font-display text-4xl text-outline", heights[i], MEDAL_BG[i])} aria-label={`Rank ${row.rank}`}>
              {row.rank}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

export function Awards({ view }: { view: View }) {
  const onStage = useOnStage();
  const byId = new Map(view.players.map((p) => [p.id, p]));
  const awards = view.awards ?? [];
  if (!awards.length) return null;
  return (
    <ul className={cn(onStage ? "flex flex-wrap justify-center gap-4" : "grid grid-cols-1 gap-2")}>
      {awards.map((a, i) => {
        const p = byId.get(a.playerId);
        return (
          <motion.li key={a.title} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 2 + i * 0.25 }} className="panel-sm flex items-center gap-3 bg-set px-4 py-3 text-outline">
            {p && <Avatar player={p} size={onStage ? "lg" : "md"} />}
            <div className="min-w-0">
              <div className={cn("font-display text-xl", onStage && "text-3xl")}>{a.title}</div>
              <div className={cn("truncate text-sm font-bold opacity-75", onStage && "text-lg")}>
                {p?.name} · {a.detail}
              </div>
            </div>
          </motion.li>
        );
      })}
    </ul>
  );
}

export function FinalScreen() {
  const { view } = useRoom();
  const [sharing, setSharing] = useState(false);
  const me = view.standings?.find((s) => s.id === view.me);
  useEffect(() => {
    sfx.fanfare();
    const t = setTimeout(() => confetti(BIG_WIN_CONFETTI), 1400);
    return () => clearTimeout(t);
  }, []);

  const share = async () => {
    setSharing(true);
    try {
      const blob = await renderPodiumCard(view, view.awards ?? []);
      if (!blob) throw new Error("Couldn't draw the card");
      const res = await shareImage(blob, `initle-${view.code}.png`, `We just played Initle! ${location.origin}`);
      if (res === "downloaded") toast("Card saved", "good");
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-center">
        <h1 className="text-5xl text-shadow-hard">Game over!</h1>
        {me && <p className="mt-1 text-muted">You finished #{me.rank} with {me.score} points</p>}
      </div>
      <Podium view={view} />
      <Awards view={view} />
      <ol className="space-y-1">
        {(view.standings ?? []).slice(3).map((row) => {
          const p = view.players.find((x) => x.id === row.id);
          return p ? (
            <li key={row.id} className="flex items-center gap-3 rounded-xl px-3 py-2 text-muted">
              <span className="w-6 text-center font-bold">{row.rank}</span>
              <Avatar player={p} size="sm" />
              <span className="flex-1">{p.name}</span>
              <span className="tabular-nums">{row.score}</span>
            </li>
          ) : null;
        })}
      </ol>
      <div className="mt-auto space-y-2">
        <PlayAgain />
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={share} disabled={sharing}>
            {sharing ? <Spinner /> : "Share results"}
          </Button>
          <Link to="/" className="flex-1">
            <Button variant="ghost" className="w-full">
              Home
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
