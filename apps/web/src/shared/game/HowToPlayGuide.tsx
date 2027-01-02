import { type ReactNode, useEffect, useState } from "react";
import { cn } from "../ui/cn";
import { Button, Chip, Modal } from "../ui/ui";
import { GAME_RULE, NAME_KINDS } from "./example";
import { GameDemo } from "./GameDemo";

type Props = {
  open: boolean;
  onClose: () => void;
  /** Today's Daily's length in seconds, asked for when its slide shows; null when it can't be known. */
  loadDailySeconds: () => Promise<number | null>;
  /** The game the player was opening: the last slide's Start closes the guide and starts it. Without one, Got it. */
  onStart?: () => void;
};

/**
 * How the game is played in three slides: the game playing itself, what counts, and the Daily and the other games.
 * Closable at any slide; each opening starts at the first.
 */
export function HowToPlayGuide({ open, onClose, loadDailySeconds, onStart }: Props) {
  const slide = useSlideFromFirst(open);
  const { title, Content } = GUIDE_SLIDES[slide.index]!;
  const isLast = slide.index === GUIDE_SLIDES.length - 1;
  const next = () => {
    if (!isLast) return slide.set(slide.index + 1);
    onClose();
    onStart?.();
  };
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-5">
        <p className="sr-only" aria-live="polite">
          {title}, {slide.index + 1} of {GUIDE_SLIDES.length}
        </p>
        <Content loadDailySeconds={loadDailySeconds} />
        <SlideDots slide={slide.index} />
        <div className="flex gap-2">
          {slide.index > 0 && (
            <Button variant="secondary" size="lg" onClick={() => slide.set(slide.index - 1)}>
              Back
            </Button>
          )}
          <Button variant={isLast && onStart ? "play" : "primary"} size="lg" className="flex-1" onClick={next}>
            {isLast ? (onStart ? "Start" : "Got it") : "Next"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The slide shown, back at the first on each opening (and still the last one while the guide closes). */
function useSlideFromFirst(open: boolean): { index: number; set: (index: number) => void } {
  const [index, setIndex] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setIndex(0);
  }
  return { index, set: setIndex };
}

type SlideProps = Pick<Props, "loadDailySeconds">;

/** The guide's slides, in order: each its title and what it shows. */
const GUIDE_SLIDES: { title: string; Content: (props: SlideProps) => ReactNode }[] = [
  { title: "How to play", Content: PlaySlide },
  { title: "What counts", Content: WhatCountsSlide },
  { title: "Every day", Content: EveryDaySlide },
];

function PlaySlide() {
  return (
    <div className="space-y-4">
      <GameDemo />
      <p className="text-center text-lg font-bold text-balance">{GAME_RULE}</p>
    </div>
  );
}

function WhatCountsSlide() {
  return (
    <div className="space-y-5">
      <NameKindChips />
      <ul className="space-y-3 text-lg">
        <GuideLine mark="✗" markClass="text-bad">
          <b>Not ordinary words</b> (a glass of tea), and not first names alone.
        </GuideLine>
        <GuideLine mark="✎" markClass="text-primary">
          <b>Typos are fine:</b> we'll ask “did you mean…?”
        </GuideLine>
      </ul>
    </div>
  );
}

function NameKindChips() {
  return (
    <ul className="flex flex-wrap justify-center gap-2" aria-label="Names that count">
      {Object.values(NAME_KINDS).map(({ emoji, label }) => (
        <li key={label}>
          <Chip icon={emoji}>{label}</Chip>
        </li>
      ))}
    </ul>
  );
}

function EveryDaySlide({ loadDailySeconds }: SlideProps) {
  const dailySeconds = useDailySeconds(loadDailySeconds);
  return (
    <ul className="space-y-3 text-lg">
      <GuideLine mark="📅">
        <b>One Daily a day:</b> the same initials for everyone, one go{dailySeconds === null ? "" : ` of ${dailySeconds} seconds`}.
      </GuideLine>
      <GuideLine mark="🔥">
        <b>Play it every day</b> to keep your streak.
      </GuideLine>
      <GuideLine mark="🎲">
        <b>Solo and rooms with friends:</b> any time, as often as you like.
      </GuideLine>
    </ul>
  );
}

/** The Daily's length once loaded; null until then, and when it can't be known. */
function useDailySeconds(loadDailySeconds: Props["loadDailySeconds"]): number | null {
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    loadDailySeconds()
      .then(setSeconds)
      .catch(() => setSeconds(null));
  }, [loadDailySeconds]);
  return seconds;
}

function GuideLine({ mark, markClass, children }: { mark: string; markClass?: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={cn("w-6 shrink-0 text-center font-extrabold", markClass)} aria-hidden>
        {mark}
      </span>
      <span>{children}</span>
    </li>
  );
}

function SlideDots({ slide }: { slide: number }) {
  return (
    <div className="flex justify-center gap-2" aria-hidden>
      {GUIDE_SLIDES.map(({ title }, index) => (
        <span key={title} className={cn("h-2.5 rounded-full transition-all", index === slide ? "w-6 bg-primary" : "w-2.5 bg-surface-2")} />
      ))}
    </div>
  );
}
