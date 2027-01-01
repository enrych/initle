import { DEFAULT_ROUNDS_SETTINGS, ENTRY_NOT_CHECKED, NO_INITIALS_YET, SECOND_MS, type LettersRange, type NamedEntity, type EntityId, type RoundLengthMs, type SoloGame } from "@initle/core/client";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { sfx } from "../../shared/effects/sound";
import { Board } from "../../shared/game/Board";
import { LettersPicker } from "../../shared/game/LettersPicker";
import { saveLastLetters, startingLetters, useOfferedLetters } from "../../shared/game/letters";
import { ROUND_LENGTH_BY_SECONDS } from "../../shared/game/round-lengths";
import { CountAndClock } from "../../shared/play/CountAndClock";
import { PlayScreen } from "../../shared/play/PlayScreen";
import { type PlayEntry, foundEntries, notCountedEntries, usePlaySession } from "../../shared/play/play-session";
import { REVEAL_PAGE_WIDTH, RevealColumns, RevealLists } from "../../shared/play/RevealLists";
import { ROUTES } from "../../shared/routing/routes";
import { cn } from "../../shared/ui/cn";
import { clockOffset, leastClockOffset, useDeadlinePassed } from "../../shared/time/time";
import { errorMessage } from "../../shared/ui/errorMessage";
import { plural } from "../../shared/ui/plural";
import { toast } from "../../shared/ui/Toasts";
import { PreGame, StartButton } from "../../shared/play/PreGame";
import { HowToPlayGuide } from "../../shared/game/HowToPlayGuide";
import { useFirstGameGuide } from "../../shared/game/first-game-guide";
import { loadDailySeconds } from "../daily";
import { Button, CTA_WIDTH, Logo, Segmented, Spinner, Stamp } from "../../shared/ui/ui";
import { checkSoloEntry, endSoloGame, loadSoloReveal, reportSoloEntry, startSoloGame } from "./solo-api";

/**
 * A game on this device: as the server started it, how far the server's clock is ahead of this one (the clock the
 * player sees), and the least it can be ahead (when the game has surely ended on the server too).
 */
type RunningGame = { game: SoloGame; clockOffset: number; leastClockOffset: number };

type Stage = { name: "setup" } | ({ name: "playing" } & RunningGame) | ({ name: "reveal"; entries: PlayEntry[] } & RunningGame);

/** What the player picks before a game: how long it runs, and how many letters its initials may have. */
type SoloChoice = { durationMs: RoundLengthMs; letters: LettersRange | null };

/**
 * Solo practice: pick a length and the letters, play random initials against the clock, see what you missed. Nothing
 * of the game is kept; the letters picked are, for the next visit.
 */
export function SoloPage() {
  const [stage, setStage] = useState<Stage>({ name: "setup" });
  const [durationMs, setDurationMs] = useState<RoundLengthMs>(DEFAULT_ROUNDS_SETTINGS.roundMs);
  const offered = useOfferedLetters();
  const [pickedLetters, setPickedLetters] = useState<LettersRange | null>(null);
  const letters = offered ? (pickedLetters ?? startingLetters(offered)) : null;
  const pickLetters = (picked: LettersRange) => {
    setPickedLetters(picked);
    saveLastLetters(picked);
  };

  return (
    <main className={cn("mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-4 safe-bottom md:max-w-xl md:py-6", stage.name === "reveal" && REVEAL_PAGE_WIDTH)}>
      <SoloHeader />
      {stage.name === "setup" && (
        <SoloSetup
          choice={{ durationMs, letters }}
          offered={offered}
          onDurationChange={setDurationMs}
          onLettersChange={pickLetters}
          onStarted={(running) => setStage({ name: "playing", ...running })}
        />
      )}
      {stage.name === "playing" && (
        <SoloGameScreen
          game={stage.game}
          clockOffset={stage.clockOffset}
          onEnded={(entries, endedGame) => setStage({ ...stage, name: "reveal", game: endedGame, entries })}
        />
      )}
      {stage.name === "reveal" && <SoloReveal game={stage.game} leastClockOffset={stage.leastClockOffset} entries={stage.entries} onPlayAgain={() => setStage({ name: "setup" })} />}
    </main>
  );
}

function SoloHeader() {
  return (
    <header className="flex items-center justify-between">
      <Link to={ROUTES.home} aria-label="Home">
        <Logo size="sm" still />
      </Link>
      <span className="font-display text-2xl text-shadow-hard">Solo</span>
    </header>
  );
}

type SoloSetupProps = {
  choice: SoloChoice;
  /** As the server offers them: undefined until they arrive, null while no initials are playable. */
  offered: LettersRange | null | undefined;
  onDurationChange: (durationMs: RoundLengthMs) => void;
  onLettersChange: (letters: LettersRange) => void;
  onStarted: (running: RunningGame) => void;
};

/** Before a game: how long to play, how many letters, and Start; before this device's first game, the guide over it. */
function SoloSetup({ choice: { durationMs, letters }, offered, onDurationChange, onLettersChange, onStarted }: SoloSetupProps) {
  const [isStarting, setIsStarting] = useState(false);
  const guide = useFirstGameGuide();
  const start = async (letters: LettersRange) => {
    setIsStarting(true);
    try {
      const sentAt = Date.now();
      const game = await startSoloGame({ durationMs, letters });
      onStarted({ game, clockOffset: clockOffset(sentAt, game.startedAt), leastClockOffset: leastClockOffset(game.startedAt) });
    } catch (e) {
      toast(errorMessage(e, "Couldn't start a game. Try again."), "bad");
      setIsStarting(false);
    }
  };
  return (
    <PreGame title="Solo practice" boardLabel="Random initials, dealt when you start">
      <div className={cn("space-y-3", CTA_WIDTH)}>
        <Choice icon="⏱️" title="Seconds">
          <Segmented label="Seconds to play" value={durationMs / SECOND_MS} options={[...ROUND_LENGTH_BY_SECONDS.keys()]} onChange={(seconds) => onDurationChange(ROUND_LENGTH_BY_SECONDS.get(seconds)!)} disabled={isStarting} />
        </Choice>
        <Choice icon="🔤" title="Letters">
          {offered && letters && <LettersPicker letters={letters} offered={offered} onChange={onLettersChange} disabled={isStarting} />}
          {offered === undefined && <Spinner />}
          {offered === null && <p className="font-bold text-muted">{NO_INITIALS_YET}</p>}
        </Choice>
      </div>
      <div className={cn("space-y-2", CTA_WIDTH)}>
        <StartButton variant="primary" isStarting={isStarting} disabled={!letters} onClick={() => letters && void start(letters)} />
        <p className="text-center text-sm font-bold text-muted">
          Practice only: no streak, nothing kept.{" "}
          <Link to={ROUTES.daily} className="text-ink underline">
            Play today's Daily
          </Link>
        </p>
      </div>
      <HowToPlayGuide open={guide.isOpen} onClose={guide.close} loadDailySeconds={loadDailySeconds} onStart={() => letters && void start(letters)} />
    </PreGame>
  );
}

/** One of Solo's choices before a game: an icon and its name, then its picker. */
function Choice({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h2 className="font-display text-lg">
        <span aria-hidden>{icon}</span> {title}
      </h2>
      {children}
    </section>
  );
}

type SoloGameScreenProps = Pick<RunningGame, "game" | "clockOffset"> & {
  /** The game is over, with these entries: its time ran out, or the player ended it (`endedGame`: as the server ended it). */
  onEnded: (entries: PlayEntry[], endedGame: SoloGame) => void;
};

/**
 * The game while its clock runs. It ends when the time is up and the last entry sent has its result, or when the
 * player ends it.
 */
function SoloGameScreen({ game, clockOffset, onEnded }: SoloGameScreenProps) {
  const play = usePlaySession((text, entries) => checkSoloEntry({ token: game.token, text, foundEntityIds: entityIdsOf(foundEntries(entries)) }));
  const isTimeUp = useDeadlinePassed(game.endsAt, clockOffset);
  const hasEnded = isTimeUp && !play.isChecking;
  const entries = useRef(play.entries);
  entries.current = play.entries;
  useEffect(() => {
    if (hasEnded) onEnded(entries.current, game);
  }, [hasEnded]);

  const submit = () => void play.submit().catch((e: unknown) => toast(errorMessage(e, ENTRY_NOT_CHECKED), "bad"));
  const endGame = async () => onEnded(entries.current, await endSoloGame({ token: game.token }));
  const header = <CountAndClock found={foundEntries(play.entries).length} deadline={game.endsAt} clockOffset={clockOffset} durationMs={game.endsAt - game.startedAt} />;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <EndGameButton onEnd={endGame} disabled={play.isChecking} />
      <PlayScreen initials={game.initials} header={header} play={play} onType={play.type} onSubmit={submit} />
    </div>
  );
}

/** Ends the game now, straight to its reveal. Above the game, far from the input and its Enter. */
function EndGameButton({ onEnd, disabled }: { onEnd: () => Promise<void>; disabled: boolean }) {
  const [isEnding, setIsEnding] = useState(false);
  const end = async () => {
    setIsEnding(true);
    try {
      await onEnd();
    } catch (e) {
      toast(errorMessage(e, "Couldn't end the game. Try again."), "bad");
      setIsEnding(false);
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-xl justify-end">
      <Button variant="secondary" size="sm" onClick={() => void end()} disabled={disabled || isEnding}>
        {isEnding ? <Spinner /> : "End game"}
      </Button>
    </div>
  );
}

/** After the game: the count, the player's entries with their reports, and the famous names they missed. */
function SoloReveal({ game, leastClockOffset, entries, onPlayAgain }: { game: SoloGame; leastClockOffset: number; entries: PlayEntry[]; onPlayAgain: () => void }) {
  const found = foundEntries(entries);
  const missed = useMissedNames(game, leastClockOffset, found);
  useEffect(() => sfx.reveal(), []);
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <RevealColumns
        result={
          <>
            <div className="flex flex-col items-center gap-4 pt-2">
              <Board initials={game.initials} size="sm" />
              <Stamp>
                {found.length} {plural(found.length, "name")}
              </Stamp>
            </div>
            <Button size="lg" className="w-full" onClick={onPlayAgain}>
              Play again
            </Button>
          </>
        }
        names={
          <>
            <RevealLists found={found} notCounted={notCountedEntries(entries)} missed={missed ?? []} onReport={(receipt) => reportSoloEntry({ token: game.token, receipt })} />
            {missed === null && (
              <div className="flex justify-center">
                <Spinner />
              </div>
            )}
          </>
        }
      />
    </motion.div>
  );
}

/**
 * The famous names the player missed, asked for once the game has surely ended on the server (which refuses the
 * reveal a moment early); null until they arrive. A failure leaves the list out.
 */
function useMissedNames(game: SoloGame, leastClockOffset: number, found: NamedEntity[]): NamedEntity[] | null {
  const [missed, setMissed] = useState<NamedEntity[] | null>(null);
  const hasEndedOnServer = useDeadlinePassed(game.endsAt, leastClockOffset);
  useEffect(() => {
    if (!hasEndedOnServer) return;
    loadSoloReveal({ token: game.token, foundEntityIds: entityIdsOf(found) })
      .then((reveal) => setMissed(reveal.missed))
      .catch((e: unknown) => {
        toast(errorMessage(e, "Couldn't load the names you missed."), "bad");
        setMissed([]);
      });
  }, [game.token, hasEndedOnServer]);
  return missed;
}

const entityIdsOf = (names: readonly NamedEntity[]): EntityId[] => names.map((name) => name.entityId);
