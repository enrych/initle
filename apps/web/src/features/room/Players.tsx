import type { ViewSeat } from "@initle/core/client";
import { Avatar } from "../../shared/ui/Avatar";
import { cn } from "../../shared/ui/cn";

/**
 * A player's avatar as rooms show it, outlined. An invite has no photo: the whole room sees it, so the friend's photo
 * shows only once they take a seat.
 */
export function RoomAvatar({ player, size = "md", dim }: { player: Pick<ViewSeat, "name"> & Partial<Pick<ViewSeat, "photoUrl">>; size?: "sm" | "md" | "lg" | "xl"; dim?: boolean }) {
  const s = size === "xl" ? "h-24 w-24 text-4xl border-4" : size === "lg" ? "h-16 w-16 text-2xl border-[3px]" : size === "md" ? "h-12 w-12 text-lg border-[3px]" : "h-8 w-8 text-sm border-2";
  return (
    <Avatar
      name={player.name}
      photoUrl={player.photoUrl ?? null}
      label={player.name}
      className={cn("border-outline shadow-[0_3px_0_var(--color-outline)]", s, dim && "opacity-40 grayscale")}
    />
  );
}
