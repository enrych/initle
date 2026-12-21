import type { View } from "@initle/core/client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ReactionBar, ReactionLayer } from "../components/Reactions";
import { TimerRing } from "../components/Timer";
import { toast } from "../components/Toasts";
import { Button, Logo, Modal, NO_ROUND_ACCENT, ROUND_META, RoundBadge, roundOfTotal, Spinner } from "../components/ui";
import { HowToPlay } from "../components/HowToPlay";
import { useRoomInvite } from "../components/InviteSheet";
import { GameSettings } from "../components/GameSettings";
import { NAME_MISSING, NameAvatarPicker } from "../components/NameAvatarPicker";
import { roomPath, stagePath } from "../components/paths";
import { api } from "../lib/api";
import { getIdentity, saveIdentity, suggestName } from "../lib/identity";
import { acceptInvite } from "../lib/invites";
import { RoomContext, useRoom, useRoomConnection } from "../lib/room";
import { sfx, sound } from "../lib/sound";
import { FinalScreen } from "../screens/Final";
import { IntroScreen } from "../screens/Intro";
import { LobbyScreen } from "../screens/Lobby";
import { PausedOverlay } from "../screens/PausedOverlay";
import { viewPhaseDurationMs } from "../screens/phaseDuration";
import { PhaseAnnouncer } from "../screens/PhaseAnnouncer";
import { PlayScreen } from "../screens/Play";
import { RaceClock, RaceIntro, RaceResults, RaceScreen } from "../screens/Race";
import { RevealScreen } from "../screens/Reveal";
import { ScoreboardScreen } from "../screens/Scoreboard";
import { VoteScreen, WriteScreen } from "../screens/Fake";
import { forgetLastRoom, rememberLastRoom } from "./lastRoom";

/** Phases where the host's Next skips the wait. In a race nothing skips: it runs on one clock. */
const SKIPPABLE_PHASES = ["intro", "reveal", "scoreboard"];
/** With no timer, the host also ends writing and voting. */
const HOST_PACED_PHASES = ["write", "vote"];
const ROUND_SKIP_PHASES = ["intro", "play", "write", "vote"];
const REACTION_PHASES = ["reveal", "scoreboard", "final", "lobby"];

function Centered({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-4 text-center">{children}</main>;
}

/** A dead end: what happened, and the way back home. */
function GoneScreen({ emoji, title, children, home = "Back home" }: { emoji: string; title: string; children?: ReactNode; home?: string }) {
  return (
    <Centered>
      <div className="text-6xl">{emoji}</div>
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      {children}
      <Link to="/">
        <Button>{home}</Button>
      </Link>
    </Centered>
  );
}

const REMOVED_TITLE = "The host removed you from this room";

export function RoomPage() {
  const code = (useParams().code ?? "").toUpperCase();
  // From an invite (push, Home's Invites, the pop-up): accepted once the join succeeds.
  const invite = useSearchParams()[0].get("invite");
  const [gate, setGate] = useState<"checking" | "name" | "ready" | "missing">("checking");
  const identity = getIdentity();
  const [name, setName] = useState(identity.name || suggestName());
  const [avatar, setAvatar] = useState(identity.avatar);

  useEffect(() => {
    let alive = true;
    api
      .roomStatus(code)
      .then((s) => {
        if (!alive) return;
        if (!s.exists) setGate("missing");
        else setGate(getIdentity().name ? "ready" : "name");
      })
      .catch(() => alive && setGate(getIdentity().name ? "ready" : "name"));
    return () => {
      alive = false;
    };
  }, [code]);

  if (gate === "checking")
    return (
      <Centered>
        <Spinner className="h-8 w-8" />
      </Centered>
    );
  if (gate === "missing") return <RoomMissing code={code} invited={!!invite} />;
  if (gate === "name")
    return (
      <Centered>
        <Logo />
        <h1 className="font-display text-2xl font-bold">Joining room {code}</h1>
        <form
          className="w-full space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return toast(NAME_MISSING, "bad");
            saveIdentity({ name: name.trim(), avatar });
            setGate("ready");
          }}
        >
          <NameAvatarPicker name={name} avatar={avatar} onName={setName} onAvatar={setAvatar} autoFocus />
          <Button size="lg" className="w-full" type="submit">
            Join
          </Button>
        </form>
      </Centered>
    );
  return <ConnectedRoom code={code} invite={invite} onBadName={() => setGate("name")} />;
}

function RoomMissing({ code, invited }: { code: string; invited?: boolean }) {
  // An invite outlives its room: rooms are wiped a while after everyone leaves.
  if (invited)
    return (
      <GoneScreen emoji="🫥" title="This room has ended" home="Home">
        <p className="text-muted">Everyone has left room {code}. Start a new one and invite them back.</p>
      </GoneScreen>
    );
  return (
    <GoneScreen emoji="🫥" title={`No room called ${code}`}>
      <p className="text-muted">It may have ended, or the code has a typo. Rooms close a few hours after everyone leaves.</p>
    </GoneScreen>
  );
}

function ConnectedRoom({ code, invite, onBadName }: { code: string; invite: string | null; onBadName: () => void }) {
  const conn = useRoomConnection(code, "player");
  const navigate = useNavigate();
  const [fatal, setFatal] = useState<{ emoji: string; title: string } | null>(null);
  const joined = !!conn.view?.me;

  // Accept only once seated, so "Bo is in!" never goes out for a join that failed (full, removed, ended).
  // An expired invite still answers with the room; the seat is what counts.
  const accepted = useRef(false);
  useEffect(() => {
    if (!joined || !invite || accepted.current) return;
    accepted.current = true;
    acceptInvite(invite).catch((e) => console.warn("accepting the invite failed", e));
    navigate(roomPath(code), { replace: true });
  }, [joined, invite, code, navigate]);

  useEffect(
    () =>
      conn.onError((e) => {
        if (e.code === "ROOM_NOT_FOUND") return;
        if (!joined) {
          // Join failures are terminal for this attempt: never leave the player on a spinner.
          if (e.code === "BAD_NAME") {
            toast(e.message, "bad");
            return onBadName();
          }
          if (e.code === "ROOM_FULL") return setFatal({ emoji: "🈵", title: "This room is full" });
          if (e.code === "BANNED") return setFatal({ emoji: "👋", title: REMOVED_TITLE });
        }
        toast(e.message, "bad");
        if (e.code === "BAD_TEXT" || e.code === "REAL_ANSWER" || e.code === "RATE_LIMITED") sfx.miss();
      }),
    [conn, joined, onBadName],
  );

  useEffect(
    () =>
      conn.onEvent((e) => {
        if (e.type === "kicked" && e.playerId === conn.view?.me) navigate("/");
      }),
    [conn, navigate],
  );

  if (conn.status === "not-found") return <RoomMissing code={code} invited={!!invite} />;
  if (fatal) return <GoneScreen emoji={fatal.emoji} title={fatal.title} />;
  if (conn.status === "kicked") return <GoneScreen emoji="👋" title={REMOVED_TITLE} />;
  if (conn.status === "replaced")
    return (
      <Centered>
        <div className="text-6xl">🪟</div>
        <h1 className="font-display text-2xl font-bold">You opened this room in another tab</h1>
        <Button onClick={() => location.reload()}>Play here instead</Button>
      </Centered>
    );
  if (!conn.view || !conn.view.me)
    return (
      <Centered>
        <Spinner className="h-8 w-8" />
        <p className="text-muted">{conn.status === "reconnecting" ? "Reconnecting…" : "Joining…"}</p>
      </Centered>
    );

  return (
    <RoomContext.Provider value={conn}>
      <RoomShell />
    </RoomContext.Provider>
  );
}

function RoomShell() {
  const room = useRoom();
  const { view, send } = room;
  const [menu, setMenu] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hostPicker, setHostPicker] = useState(false);
  // The room code in the header invites friends, in the lobby and mid-game (same sheet as the lobby button).
  const { invite, sheet } = useRoomInvite();
  const { isHost, inGame } = roomRoles(view);
  useRememberRoom(view.code);
  useLeaveWarning(inGame);
  useJoinedMidGameToast(view, inGame);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-4">
      <RoomHeader onInvite={invite} onMenu={() => setMenu(true)} onHowTo={() => setHowTo(true)} />
      {room.status !== "open" && <div className="panel-sm mt-2 bg-set px-3 py-2 text-center text-sm font-extrabold text-outline">Connection lost. Reconnecting…</div>}

      <main className="flex flex-1 flex-col py-4">
        <PhaseScreen view={view} />
      </main>
      <PhaseAnnouncer />
      {REACTION_PHASES.includes(view.phase) && <ReactionDock />}
      <ReactionLayer subscribe={room.onEvent} avatarOf={(id) => view.players.find((p) => p.id === id)?.avatar ?? ""} />

      <RoomMenu open={menu} onClose={() => setMenu(false)} onHowTo={() => setHowTo(true)} onSettings={() => setSettingsOpen(true)} onHostPicker={() => setHostPicker(true)} />
      <Modal open={howTo} onClose={() => setHowTo(false)} title="How to play">
        <HowToPlay />
      </Modal>
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Game settings">
        <GameSettings view={view} send={send} canEdit={isHost} />
        {!isHost && <p className="mt-4 text-center text-sm font-bold text-muted">Only the host can change these.</p>}
      </Modal>
      <HostPicker open={hostPicker} onClose={() => setHostPicker(false)} />
      {sheet}
      {view.paused && <PausedOverlay />}
    </div>
  );
}

function useRememberRoom(code: string) {
  useEffect(() => {
    rememberLastRoom(code);
  }, [code]);
}

/** Closing the tab or hitting back mid-game asks first (the seat is kept either way). */
function useLeaveWarning(inGame: boolean) {
  useEffect(() => {
    if (!inGame) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inGame]);
}

/** Joining a game that's already running: say where we are, once. */
function useJoinedMidGameToast(view: View, inGame: boolean) {
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current) return;
    greeted.current = true;
    if (view.round && inGame) toast(`You joined in ${roundOfTotal(view.round).toLowerCase()}. Jump in!`, "info", 4000);
  }, [view.round, inGame]);
}

/** The screen for the room's phase; a race has its own intro and results. */
function PhaseScreen({ view }: { view: View }) {
  const race = !!view.race;
  switch (view.phase) {
    case "lobby":
      return <LobbyScreen />;
    case "intro":
      return race ? <RaceIntro view={view} /> : <IntroScreen />;
    case "play":
      return <PlayScreen />;
    case "write":
      return <WriteScreen />;
    case "vote":
      return <VoteScreen />;
    case "reveal":
      return <RevealScreen />;
    case "scoreboard":
      return <ScoreboardScreen />;
    case "race":
      return <RaceScreen />;
    case "final":
      return race ? <RaceResults /> : <FinalScreen />;
  }
}

/** The room code (tap to invite), the phase's clock, pause and the menu; under it, the round's bar. */
function RoomHeader({ onInvite, onMenu, onHowTo }: { onInvite: () => void; onMenu: () => void; onHowTo: () => void }) {
  const { view } = useRoom();
  const showRoundBar = view.round && view.phase !== "final" && view.phase !== "lobby";
  return (
    <header className="sticky top-0 z-30 -mx-4 border-b-[3px] border-outline bg-bg/90 backdrop-blur">
      <div className="flex items-center gap-2 px-4 py-2">
        <button
          onClick={onInvite}
          className="btn3d rounded-xl bg-cream px-3 py-1 font-display text-xl tracking-[0.2em] text-outline"
          aria-label={`Room code ${view.code}. Tap to invite friends`}
        >
          {view.code}
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          <PhaseClock />
          <PauseButton />
          <button onClick={onMenu} className="btn3d flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 font-display text-xl" aria-label="Menu">
            ⋯
          </button>
        </div>
      </div>
      {showRoundBar && <RoundBar onHowTo={onHowTo} />}
    </header>
  );
}

/** The race's clock, else the phase's timer ring (none for an untimed phase). */
function PhaseClock() {
  const { view, offset } = useRoom();
  if (view.phase === "race" && view.race) return <RaceClock view={view} offset={offset} />;
  if (!view.deadline) return null;
  const color = view.round ? ROUND_META[view.round.type].color : NO_ROUND_ACCENT;
  return <TimerRing deadline={view.deadline} offset={offset} total={viewPhaseDurationMs(view)} color={color} size={40} />;
}

function PauseButton() {
  const { view, send } = useRoom();
  if (!roomRoles(view).canPause) return null;
  return (
    <button
      onClick={() => send({ type: view.paused ? "resume" : "pause" })}
      className="btn3d flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 font-display text-lg"
      aria-label={view.paused ? "Resume game" : "Pause game"}
    >
      {view.paused ? "▶" : "⏸"}
    </button>
  );
}

/** Which round of how many, its kind and multiplier, how to play, and the host's Next. */
function RoundBar({ onHowTo }: { onHowTo: () => void }) {
  const { view, send } = useRoom();
  const r = view.round!;
  return (
    <div className="flex h-11 items-center gap-2 border-t-2 border-outline/60 bg-bg-deep/50 px-4">
      <span className="font-display text-base tabular-nums text-muted">
        Round {r.index + 1}/{r.total}
      </span>
      <RoundBadge type={r.type} />
      {r.multiplier > 1 && <span className="rounded-lg border-2 border-outline bg-set px-1.5 font-display text-sm text-outline">×{r.multiplier}</span>}
      <div className="ml-auto flex items-center gap-1.5">
        <button onClick={onHowTo} className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-outline bg-surface-2 font-display text-sm" aria-label="How to play">
          ?
        </button>
        {canSkipWait(view) && (
          <button onClick={() => send({ type: "next" })} className="btn3d flex h-8 items-center rounded-xl bg-set px-2.5 font-display text-sm text-outline" aria-label="Next: skip the wait">
            Next ▸
          </button>
        )}
      </div>
    </div>
  );
}

/** The host's Next: skips a timed wait; with no timer, it also ends writing and voting. Never in a race. */
function canSkipWait(view: View): boolean {
  const { isHost, race } = roomRoles(view);
  if (!isHost || race || view.paused) return false;
  const untimed = view.settings.speed === "untimed";
  return SKIPPABLE_PHASES.includes(view.phase) || (untimed && HOST_PACED_PHASES.includes(view.phase));
}

function ReactionDock() {
  const { send } = useRoom();
  return (
    <div className="sticky bottom-0 -mx-4 border-t-[3px] border-outline bg-bg/90 px-4 py-1 backdrop-blur safe-bottom">
      <ReactionBar onReact={(emoji) => send({ type: "react", emoji })} />
    </div>
  );
}

/** What this player may do in the room right now. */
function roomRoles(view: View) {
  const isHost = view.hostId === view.me;
  const inGame = view.phase !== "lobby" && view.phase !== "final";
  // A race runs on one clock: no Next, no skipping, settings locked (the reducer refuses them).
  const race = !!view.race;
  const canPause = isHost && inGame && (view.deadline !== null || !!view.paused);
  return { isHost, inGame, race, canPause };
}

type RoomMenuProps = { open: boolean; onClose: () => void; onHowTo: () => void; onSettings: () => void; onHostPicker: () => void };

/** Sound, the TV screen, how to play, settings, the host's controls and leaving. */
function RoomMenu({ open, onClose, onHowTo, onSettings, onHostPicker }: RoomMenuProps) {
  const { view, send } = useRoom();
  const { isHost, inGame, race, canPause } = roomRoles(view);
  const [muted, setMuted] = useState(sound.muted);
  const navigate = useNavigate();
  const closeMenu = (then: () => void) => () => {
    onClose();
    then();
  };

  useEffect(() => {
    const off = sound.subscribe(setMuted);
    return () => void off();
  }, []);

  return (
    <Modal open={open} onClose={onClose} title="Menu">
      <div className="space-y-2">
        <Button variant="secondary" className="w-full" onClick={() => sound.setMuted(!muted)}>
          {muted ? "🔇 Sound off: turn on" : "🔊 Sound on: turn off"}
        </Button>
        <Button variant="secondary" className="w-full" onClick={() => window.open(stagePath(view.code), "_blank")}>
          Open stage screen (TV)
        </Button>
        <Button
          variant="secondary"
          className="w-full"
          onClick={closeMenu(onHowTo)}
        >
          How to play
        </Button>
        {view.phase !== "final" && !(race && inGame) && (
          <Button variant="secondary" className="w-full" onClick={closeMenu(onSettings)}>
            {isHost ? "Game settings" : "View game settings"}
          </Button>
        )}
        {isHost && inGame && (
          <div className="space-y-2 rounded-2xl border-[3px] border-dashed border-cream/25 p-3">
            <p className="text-xs font-extrabold tracking-wide text-muted uppercase">Host controls</p>
            {canPause && (
              <Button variant="secondary" className="w-full" onClick={closeMenu(() => send({ type: view.paused ? "resume" : "pause" }))}>
                {view.paused ? "▶ Resume game" : "⏸ Pause game"}
              </Button>
            )}
            {!race && ROUND_SKIP_PHASES.includes(view.phase) && (
              <Button variant="secondary" className="w-full" onClick={closeMenu(() => send({ type: "skip" }))}>
                Skip this round
              </Button>
            )}
            <Button variant="secondary" className="w-full" onClick={closeMenu(onHostPicker)}>
              Make someone else host
            </Button>
            <Button variant="danger" className="w-full" onClick={closeMenu(() => confirm("End the game now and show the final scores?") && send({ type: "end" }))}>
              End game now
            </Button>
          </div>
        )}
        {isHost && view.phase === "lobby" && (
          <Button variant="secondary" className="w-full" onClick={closeMenu(onHostPicker)}>
            Make someone else host
          </Button>
        )}
        <Button
          variant="danger"
          className="w-full"
          onClick={() => {
            if (inGame && !confirm("Leave the game? Your score is kept if you come back with the room code.")) return;
            forgetLastRoom();
            navigate("/");
          }}
        >
          Leave room
        </Button>
        <p className="pt-2 text-center text-xs text-muted">Signed in as {getIdentity().name}. Your seat is saved if you come back.</p>
      </div>
    </Modal>
  );
}

function HostPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { view, send } = useRoom();
  const others = view.players.filter((p) => p.id !== view.me && p.connected);
  return (
    <Modal open={open} onClose={onClose} title="Make someone host">
      <ul className="space-y-2">
        {others.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => {
                  send({ type: "host", target: p.id });
                  onClose();
                  toast(`${p.name} is now the host`, "good");
                }}
                className="panel-sm flex w-full items-center gap-3 p-2.5 text-left font-extrabold hover:bg-surface-2"
              >
                <span className="text-2xl">{p.avatar}</span>
                {p.name}
              </button>
            </li>
          ))}
        {others.length === 0 && <p className="text-muted">Nobody else is connected right now.</p>}
      </ul>
    </Modal>
  );
}
