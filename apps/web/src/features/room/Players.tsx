import type { ViewSeat } from "@initle/core/client";
import { cn } from "../../shared/ui/cn";

const AVATAR_BG = ["#3f8cff", "#ff4fa0", "#ffc531", "#3ee07f", "#9b6bff", "#ff8a3d", "#2fd1d1", "#ff6b6b"];

function hashName(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

export function Avatar({ player, size = "md", dim }: { player: Pick<ViewSeat, "avatar" | "name">; size?: "sm" | "md" | "lg" | "xl"; dim?: boolean }) {
  const s =
    size === "xl" ? "h-24 w-24 text-6xl border-4" : size === "lg" ? "h-16 w-16 text-4xl border-[3px]" : size === "md" ? "h-12 w-12 text-[1.7rem] border-[3px]" : "h-8 w-8 text-lg border-2";
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full border-outline shadow-[0_3px_0_var(--color-outline)]", s, dim && "opacity-40 grayscale")}
      style={{ background: AVATAR_BG[hashName(player.name) % AVATAR_BG.length] }}
      aria-label={player.name}
      role="img"
    >
      {player.avatar}
    </span>
  );
}
