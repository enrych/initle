import { motion } from "motion/react";
import { cn } from "../ui/cn";
import { spacedInitials } from "./initials";

type Size = "sm" | "md" | "lg" | "xl";

const MAX_CELL_REM: Record<Size, number> = { sm: 1.5, md: 2.5, lg: 6.5, xl: 6.5 };
const GAP_PX: Record<Size, number> = { sm: 6, md: 8, lg: 16, xl: 16 };
/** The hero board (xl) stops short of a phone's full width, so the tiles never crowd the screen's edges. */
const BOARD_WIDTH: Record<Size, string> = { sm: "", md: "", lg: "", xl: "mx-auto max-w-72 md:max-w-none" };
/** The fewest tiles a row is sized for, so one or two initials don't fill the whole width. */
const MIN_TILES_PER_ROW = 3;
/** Face-down tiles are always this many: the real initials' length stays secret until the game starts. */
const FACE_DOWN_TILES = 3;
const FACE_DOWN_LETTER = "?";
const TILE_CLASS =
  "flex shrink-0 items-center justify-center border-[3px] border-outline bg-play font-display leading-none text-white uppercase shadow-[0_4px_0_var(--color-outline),inset_0_-4px_0_rgb(0_0_0/0.18)] select-none";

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
  return (
    <Tiles letters={letters} size={size} label={spacedInitials(initials)} className={className}>
      {(letter, i) => (
        <motion.span
          key={`${i}-${letter}`}
          initial={{ rotateY: 90, scale: 0.8 }}
          animate={{ rotateY: 0, scale: 1, rotate: i % 2 ? 3 : -3 }}
          transition={{ type: "spring", stiffness: 420, damping: 18, delay: i * 0.03 }}
          className={TILE_CLASS}
          style={tileStyle(letters.length, size)}
          aria-hidden
        >
          {letter}
        </motion.span>
      )}
    </Tiles>
  );
}

/** A board before its initials are dealt: "?" tiles, which the game's Board turns over when it starts. */
export function FaceDownBoard({ size = "md", label, className }: { size?: Size; label: string; className?: string }) {
  const letters = Array<string>(FACE_DOWN_TILES).fill(FACE_DOWN_LETTER);
  return (
    <Tiles letters={letters} size={size} label={label} className={className}>
      {(letter, i) => (
        <span key={i} className={TILE_CLASS} style={{ ...tileStyle(letters.length, size), rotate: `${i % 2 ? 3 : -3}deg` }} aria-hidden>
          {letter}
        </span>
      )}
    </Tiles>
  );
}

function Tiles({ letters, size, label, className, children }: { letters: string[]; size: Size; label: string; className?: string; children: (letter: string, i: number) => React.ReactNode }) {
  return (
    <div className={cn("flex w-full items-center justify-center [container-type:inline-size]", BOARD_WIDTH[size], className)} style={{ gap: GAP_PX[size] }} role="img" aria-label={label}>
      {letters.map(children)}
    </div>
  );
}
