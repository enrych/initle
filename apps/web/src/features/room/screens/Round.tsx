import type { RoundsView } from "@initle/core/client";
import { PlayScreen } from "../../../shared/play/PlayScreen";
import { type PlayEntry, usePlaySession } from "../../../shared/play/play-session";
import { errorMessage } from "../../../shared/ui/errorMessage";
import { toast } from "../../../shared/ui/Toasts";
import { LiveCounts } from "../LiveCounts";
import { useRoom } from "../room";

type Round = NonNullable<RoundsView["round"]>;

/** The round being played: the shared play screen, with every player's live count in its header. */
export function RoundScreen() {
  const { view } = useRoom();
  const round = view.round!;
  // A new round is a new game for the play screen: its input, correction and entries start over.
  return <RoundPlay key={round.index} round={round} />;
}

function RoundPlay({ round }: { round: Round }) {
  const { view, offset, checkEntry } = useRoom();
  const play = usePlaySession((text) => checkEntry(text), entriesSoFar(round));
  const submit = () => void play.submit().catch((e: unknown) => toast(errorMessage(e, "Couldn't check that. Try again."), "bad"));
  return (
    <PlayScreen
      initials={round.initials}
      deadline={view.deadline ?? view.serverNow + (view.paused?.remaining ?? 0)}
      clockOffset={offset}
      durationMs={view.settings.roundMs}
      play={play}
      onType={play.type}
      onSubmit={submit}
      counts={<LiveCounts view={view} />}
    />
  );
}

/** What the player entered in this round before the screen opened (a reload, a reconnect), newest first. */
function entriesSoFar(round: Round): PlayEntry[] {
  const found = round.myFinds.map((name): PlayEntry => ({ kind: "found", ...name }));
  const notCounted = round.myNotCounted.map((text): PlayEntry => ({ kind: "not-counted", text }));
  return [...found.reverse(), ...notCounted.reverse()];
}
