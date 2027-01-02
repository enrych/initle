import { ENTRY_NOT_CHECKED } from "@initle/core/client";
import type { PlaySession, PlayState } from "../../../shared/play/play-session";
import { PlayScreen } from "../../../shared/play/PlayScreen";
import { StuckHintLine } from "../../../shared/play/StuckHint";
import { errorMessage } from "../../../shared/ui/errorMessage";
import { TimerRing } from "../../../shared/ui/TimerRing";
import { toast } from "../../../shared/ui/Toasts";
import { LiveCounts } from "../LiveCounts";
import { useRoom } from "../room";

type Play = PlayState & Pick<PlaySession, "type" | "submit">;

/** The round being played: the shared play screen, every player's live count and the clock in its header. */
export function RoundScreen({ play }: { play: Play }) {
  const { view, offset } = useRoom();
  const round = view.round!;
  const submit = () => void play.submit().catch((e: unknown) => toast(errorMessage(e, ENTRY_NOT_CHECKED), "bad"));
  // While paused the room has no deadline: the clock shows the time the round had left, under the pause overlay.
  const deadline = view.deadline ?? view.serverNow + (view.paused?.remaining ?? 0);
  const header = (
    <div className="flex items-center justify-between gap-2">
      <LiveCounts view={view} />
      <TimerRing deadline={deadline} offset={offset} total={view.settings.roundMs} />
    </div>
  );
  // The room's count, not this screen's entries: a player who reloads mid-round keeps their finds.
  const hint = <StuckHintLine initials={round.initials} shownWithMsLeft={round.stuckHintShownWithMsLeft} deadline={view.deadline} clockOffset={offset} found={round.myFinds.length} />;
  return <PlayScreen initials={round.initials} header={header} hint={hint} play={play} onType={play.type} onSubmit={submit} />;
}
