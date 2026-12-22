import { buildBoard, CONFIG } from "@initle/core/client";
import { cn } from "../ui/cn";
import { Board } from "./Board";
import { ROUND_META } from "../ui/ui";

const example = (stage: number) => buildBoard("Piece of cake", stage, new Set(), false);

export function HowToPlay() {
  return (
    <div className="space-y-5 text-[15px] leading-relaxed">
      <p className="text-muted">
        Every puzzle is a phrase shown only as its <b className="text-ink">initials</b>. A Classic game is {CONFIG.ROUNDS_MIN}–{CONFIG.ROUNDS_MAX} rounds of two kinds, so knowing trivia isn't the only way to win.
      </p>
      <section className="space-y-2">
        <h3 className={cn("font-display text-lg font-bold", ROUND_META.crack.text)}>Crack it</h3>
        <p>Guess the phrase. Every few seconds (the host picks the speed) you get another hint: word lengths, then the clue, then letters. Solve earlier for more points.</p>
        <div className="space-y-3 rounded-2xl bg-bg-deep p-4">
          <Board tiles={example(0)} type="crack" size="sm" />
          <Board tiles={example(3)} type="crack" size="sm" />
        </div>
        <p className="text-sm text-muted">Words you get right turn green on your screen, so partial guesses still count.</p>
      </section>
      <section className="space-y-2">
        <h3 className={cn("font-display text-lg font-bold", ROUND_META.fake.text)}>Fake it</h3>
        <p>
          Everyone writes a fake that fits the letters (<i>P·O·C</i> → “Pizza Or Crumble”). Then all the answers appear, the real one hidden among them. Vote for the real one:
          +{CONFIG.FOUND_REAL_POINTS} if you find it, +{CONFIG.FOOLED_POINTS} for every player your fake fools.
        </p>
      </section>
      <section className="panel-sm p-4 text-sm text-muted">
        <b className="text-ink">Scoring:</b> {CONFIG.STAGE_POINTS[0]} → {CONFIG.STAGE_POINTS.at(-1)} points by hint, +{CONFIG.FIRST_BONUS} for the first solver, {CONFIG.LOCKED_WORD_POINTS} per correct word if you don't finish. The final round scores ×{CONFIG.FINAL_MULTIPLIER}.
      </section>
    </div>
  );
}
