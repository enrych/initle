import { Chip } from "../ui/ui";
import { cn } from "../ui/cn";
import { Board } from "./Board";
import { GAME_EXAMPLE } from "./example";

/** The example initials as tiles, and names that count for them as chips under them. `size`: the tiles'. */
export function GameExample({ size = "sm", className }: { size?: "sm" | "xl"; className?: string }) {
  return (
    <figure className={cn("space-y-3 text-center", className)} aria-label="Example">
      <Board initials={GAME_EXAMPLE.initials} size={size} />
      <figcaption>
        <ul className="flex flex-wrap justify-center gap-2">
          {GAME_EXAMPLE.names.map(({ text }) => (
            <li key={text}>
              <Chip icon={<span className="text-good">✓</span>}>{text}</Chip>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
