import { CONFIG, REACTIONS, type GameEvent } from "@initle/core/client";
import { useOnStage } from "../../shared/ui/screenSize";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

type Flying = { id: number; emoji: string; x: number; avatar: string };
let nextFlyingId = 1;

const FLY_MS = 2600;
const MAX_FLYING = 20;


export function ReactionLayer({ subscribe, avatarOf }: { subscribe: (fn: (e: GameEvent) => void) => () => void; avatarOf: (id: string) => string }) {
  const onStage = useOnStage();
  const [list, setList] = useState<Flying[]>([]);
  const avatarRef = useRef(avatarOf);
  avatarRef.current = avatarOf;
  useEffect(
    () =>
      subscribe((e) => {
        if (e.type !== "reaction") return;
        const flying = { id: nextFlyingId++, emoji: e.emoji, x: 10 + Math.random() * 80, avatar: avatarRef.current(e.playerId) };
        setList((l) => [...l.slice(-MAX_FLYING), flying]);
        setTimeout(() => setList((l) => l.filter((x) => x.id !== flying.id)), FLY_MS);
      }),
    [subscribe],
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden>
      <AnimatePresence>
        {list.map((f) => (
          <motion.div
            key={f.id}
            className={onStage ? "absolute bottom-0 text-7xl" : "absolute bottom-24 text-4xl"}
            style={{ left: `${f.x}%` }}
            initial={{ y: 0, opacity: 0, scale: 0.5 }}
            animate={{ y: onStage ? -700 : -420, opacity: [0, 1, 1, 0], scale: 1 }}
            transition={{ duration: 2.4, ease: "easeOut" }}
          >
            {f.emoji}
            <span className={onStage ? "ml-1 text-4xl" : "ml-0.5 text-lg"}>{f.avatar}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function ReactionBar({ onReact }: { onReact: (emoji: (typeof REACTIONS)[number]) => void }) {
  const last = useRef(0);
  return (
    <div className="flex justify-center gap-1" role="group" aria-label="Reactions">
      {REACTIONS.map((r) => (
        <button
          key={r}
          onClick={() => {
            if (Date.now() - last.current < CONFIG.REACT_MIN_MS) return;
            last.current = Date.now();
            onReact(r);
          }}
          className="flex h-12 w-12 items-center justify-center rounded-2xl text-[1.7rem] transition hover:-translate-y-1 hover:bg-white/10 active:scale-75"
          aria-label={`React ${r}`}
        >
          {r}
        </button>
      ))}
    </div>
  );
}
