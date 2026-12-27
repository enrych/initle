import { EntryReportKind, type EntryReport } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect } from "react";
import { sfx } from "../../../shared/effects/sound";
import { Board } from "../../../shared/game/Board";
import { MissedList, NotCountedList, ReportButton } from "../../../shared/play/RevealLists";
import { Button } from "../../../shared/ui/ui";
import { useRoom } from "../room";
import { roundLabel } from "../round-label";
import { RoundNames, RoundStandings } from "../RoundResults";

const NOT_SENT = "Not connected. Try again in a moment.";

/** A round's end: who found what and what it scored, the scores so far, the player's own reports, and the misses. */
export function RevealScreen() {
  const { view, send } = useRoom();
  const round = view.round!;
  const reveal = view.reveal!;
  const isHost = view.hostId === view.me;
  const isLastRound = round.index + 1 === round.total;
  useEffect(() => sfx.reveal(), []);

  const report = async (entry: EntryReport) => {
    if (!send({ type: "report", ...entry })) throw new Error(NOT_SENT);
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-1 flex-col gap-4">
      <div className="flex flex-col items-center gap-2">
        <p className="font-display text-lg text-muted">{roundLabel(round)}</p>
        <Board initials={round.initials} size="sm" />
      </div>
      <RoundStandings view={{ ...view, reveal }} />
      {isHost && (
        <Button size="lg" className="w-full" onClick={() => send({ type: "next" })}>
          {isLastRound ? "Final scores" : "Next round"}
        </Button>
      )}
      <RoundNames
        view={{ ...view, reveal }}
        reportOn={(name) => <ReportButton label="Shouldn't count" onReport={() => report({ kind: EntryReportKind.SHOULD_NOT_COUNT, text: name.name })} />}
      />
      <NotCountedList notCounted={round.myNotCounted} onReport={report} />
      <MissedList missed={reveal.misses} />
    </motion.div>
  );
}
