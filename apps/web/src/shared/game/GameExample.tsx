import { cn } from "../ui/cn";
import { Board } from "./Board";
import { GAME_EXAMPLE } from "./example";

/**
 * The example initials as tiles, and names that count for them as chips under them. `size`: the tiles'; `boardClassName`
 * bounds the board's width, which the tiles grow to fill.
 */
export function GameExample({ size = "sm", className, boardClassName }: { size?: "sm" | "xl"; className?: string; boardClassName?: string }) {
  return (
    <figure className={cn("space-y-3 text-center", className)} aria-label="Example">
      <Board initials={GAME_EXAMPLE.initials} size={size} className={boardClassName} />
      <figcaption>
        <ul className="flex flex-wrap justify-center gap-2">
          {GAME_EXAMPLE.names.map((name) => (
            <li key={name} className="rounded-full border-2 border-outline bg-surface-2 px-3 py-1 text-sm font-extrabold md:text-base">
              <span className="text-good" aria-hidden>
                ✓{" "}
              </span>
              {name}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
