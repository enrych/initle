import { SocketRole } from "@initle/core/client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "../../shared/ui/Toasts";
import { Button, Logo, Spinner } from "../../shared/ui/ui";
import { NAME_MISSING, NameAvatarPicker } from "../../shared/ui/NameAvatarPicker";
import { roomPath } from "../../shared/routing/routes";
import { api } from "../../shared/api/api";
import { getIdentity, saveIdentity, suggestName } from "../../shared/player/identity";
import { acceptInvite } from "../invites/invites";
import { RoomContext, useRoomConnection } from "./room";
import { RoomShell } from "./RoomShell";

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
  const conn = useRoomConnection(code, SocketRole.PLAYER);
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
          // The room shows the game meanwhile (WaitingForNextGame) and seats the player once it's over.
          if (e.code === "GAME_IN_PROGRESS") return;
        }
        toast(e.message, "bad");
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
  if (conn.view && !conn.view.me) return <WaitingForNextGame />;
  if (!conn.view)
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

/** Turned away while a game is on: the player joins by themselves once the room is back in the lobby. */
function WaitingForNextGame() {
  return (
    <Centered>
      <div className="text-6xl">⏳</div>
      <h1 className="font-display text-2xl font-bold">Game in progress</h1>
      <p className="text-muted">You'll be in the next one. Stay on this page.</p>
    </Centered>
  );
}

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

