import { motion } from "motion/react";
import { useOnStage } from "../../../shared/ui/screenSize";
import { Button } from "../../../shared/ui/ui";
import { cn } from "../../../shared/ui/cn";
import { useRoom } from "../room";

/** Full-screen "paused" card for everyone; the host gets the Resume button. */
export function PausedOverlay() {
  const onStage = useOnStage();
  const { view, send } = useRoom();
  const isHost = view.hostId === view.me;
  const host = view.players.find((p) => p.host);
  const auto = view.paused?.auto;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-bg-deep/80 p-6 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Game paused">
      <motion.div initial={{ scale: 0.8, rotate: -4 }} animate={{ scale: 1, rotate: -2 }} transition={{ type: "spring", stiffness: 400, damping: 18 }} className={cn("panel space-y-4 text-center", onStage ? "w-full max-w-3xl p-14" : "max-w-sm p-6")}>
        <div className={onStage ? "text-9xl" : "text-6xl"} aria-hidden>
          ⏸
        </div>
        <h2 className={cn("text-shadow-hard", onStage ? "text-8xl" : "text-4xl")}>Paused</h2>
        <p className={cn("font-bold text-muted", onStage ? "text-3xl" : "text-base")}>
          {auto ? "Everyone stepped away, so the game paused itself." : `${host?.name ?? "The host"} paused the game. Timers are frozen.`}
        </p>
        {isHost && !onStage ? (
          <Button size="lg" className="w-full" onClick={() => send({ type: "resume" })}>
            ▶ Resume
          </Button>
        ) : (
          <p className={cn("font-extrabold", onStage ? "text-2xl" : "text-sm")}>Waiting for {host?.name ?? "the host"} to resume…</p>
        )}
      </motion.div>
    </div>
  );
}
