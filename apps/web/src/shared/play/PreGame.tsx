import type { ComponentProps, ReactNode } from "react";
import { FaceDownBoard } from "../game/Board";
import { Button, Spinner } from "../ui/ui";

/**
 * A game's start screen, the Daily's and Solo's alike: one centred column, vertically centred, with the game's name and
 * its initials face down as the hero; `children` (what the game is, its choices, Start) under them.
 */
export function PreGame({ title, boardLabel, children }: { title: string; boardLabel: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col justify-center gap-6 md:gap-8">
      <div className="space-y-4 md:space-y-5">
        <h1 className="text-center text-4xl text-shadow-hard md:text-5xl">{title}</h1>
        <FaceDownBoard size="xl" label={boardLabel} />
      </div>
      {children}
    </div>
  );
}

/** Start: the screen's fat call to action, a spinner while the game is being started. */
export function StartButton({ variant, isStarting, disabled, onClick }: { variant: ComponentProps<typeof Button>["variant"]; isStarting: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Button size="lg" variant={variant} className="h-20 w-full text-3xl md:h-24 md:text-4xl" onClick={onClick} disabled={isStarting || disabled}>
      {isStarting ? <Spinner /> : "Start"}
    </Button>
  );
}
