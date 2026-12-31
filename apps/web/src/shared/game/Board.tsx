import { motion } from "motion/react";
import { cn } from "../ui/cn";
import { spacedInitials } from "./initials";

type Size = "sm" | "md" | "lg" | "xl";

const MAX_CELL_REM: Record<Size, number> = { sm: 1.5, md: 2.5, lg: 6.5, xl: 8 };
const GAP_PX: Record<Size, number> = { sm: 6, md: 8, lg: 16, xl: 16 };
/** The fewest tiles a row is sized for, so one or two initials don't fill the whole width. */
const MIN_TILES_PER_ROW = 3;

/**
 * Tile size that always fits the initials on one line: min(max size, container width / tiles).
 * Uses container query units, so it adapts to phones, the stage screen and modals alike.
 */
function tileStyle(tiles: number, size: Size): React.CSSProperties {
  const perRow = Math.max(MIN_TILES_PER_ROW, tiles);
  const width = `min(${MAX_CELL_REM[size]}rem, calc((100cqw - ${(perRow - 1) * GAP_PX[size]}px) / ${perRow}))`;
  return { width, height: `calc(${width} * 1.2)`, fontSize: `calc(${width} * 0.6)`, borderRadius: `calc(${width} * 0.2)` };
}

/** The initials board: one tile per initial ("BB" is two tiles), as the names index writes initials. */
export function Board({ initials, size = "md", className }: { initials: string; size?: Size; className?: string }) {
  const letters = [...initials];
  const tile = tileStyle(letters.length, size);
  return (
    <div className={cn("flex w-full items-center justify-center [container-type:inline-size]", className)} style={{ gap: GAP_PX[size] }} role="img" aria-label={spacedInitials(initials)}>
      {letters.map((letter, i) => (
        <motion.span
          key={`${i}-${letter}`}
          initial={{ rotateY: 90, scale: 0.8 }}
          animate={{ rotateY: 0, scale: 1, rotate: i % 2 ? 3 : -3 }}
          transition={{ type: "spring", stiffness: 420, damping: 18, delay: i * 0.03 }}
          className="flex shrink-0 items-center justify-center border-[3px] border-outline bg-play font-display leading-none text-white uppercase shadow-[0_4px_0_var(--color-outline),inset_0_-4px_0_rgb(0_0_0/0.18)] select-none"
          style={tile}
          aria-hidden
        >
          {letter}
        </motion.span>
      ))}
    </div>
  );
}
