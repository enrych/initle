import { motion } from "motion/react";
import { useEffect } from "react";
import { sfx } from "../../../shared/effects/sound";
import { Board } from "../../../shared/game/Board";
import { type PlayEntry, foundEntries, notCountedEntries } from "../../../shared/play/play-session";
import { RevealLists } from "../../../shared/play/RevealLists";
import { Button } from "../../../shared/ui/ui";
import { roomRoles, useRoom } from "../room";
import { roundLabel } from "../round-label";
import { RoundNames, RoundStandings } from "../RoundResults";

/**
 * A round's end: the scores so far, every name found with its finders and points, then the player's own entries with
 * their reports, and the famous names nobody found.
 */
export function RevealScreen({ entries }: { entries: PlayEntry[] }) {
  const { view, send, reportEntry } = useRoom();
  const round = view.round!;
  const reveal = view.reveal!;
  const { isHost } = roomRoles(view);
  const isLastRound = round.index + 1 === round.total;
  useEffect(() => sfx.reveal(), []);

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-1 flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-6">
      <div className="flex flex-col gap-4">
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
      </div>
      <div className="flex flex-col gap-4">
        <RoundNames view={{ ...view, reveal }} />
        <RevealLists found={foundEntries(entries)} notCounted={notCountedEntries(entries)} missed={reveal.misses} onReport={reportEntry} />
      </div>
    </motion.div>
  );
}
