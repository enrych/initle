import { cn } from "../ui/cn";
import { Board } from "./Board";
import { GAME_EXAMPLE } from "./example";

/** The example initials as tiles, and names that count for them. */
export function GameExample({ className }: { className?: string }) {
  return (
    <figure className={cn("space-y-2 rounded-2xl bg-bg-deep p-4 text-center", className)} aria-label="Example">
      <Board initials={GAME_EXAMPLE.initials} size="sm" />
      <figcaption className="text-sm font-bold text-muted">
        <span aria-hidden>→ </span>
        {GAME_EXAMPLE.names.join(" · ")}
      </figcaption>
    </figure>
  );
}
