import { type ClientMessage, type GameEvent, parseJson, RoomCloseCode, type ServerMessage, type View } from "@initle/core/client";
import PartySocket from "partysocket";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getIdentity } from "../../shared/player/identity";
import { playerReady } from "../../shared/player/player";

export type ConnStatus = "connecting" | "open" | "reconnecting" | "not-found" | "kicked" | "replaced";
type RoomError = { code: string; message: string };

export type RoomApi = {
  view: View | null;
  status: ConnStatus;
  offset: number;
  send: (msg: ClientMessage) => void;
  onEvent: (fn: (e: GameEvent) => void) => () => void;
  onError: (fn: (e: RoomError) => void) => () => void;
};

const PING_INTERVAL_MS = 15_000;
/** Shown until the player picks a name. */
const UNNAMED_PLAYER = "Player";
/** Close codes the room ends a socket with for good; the socket then stays closed. */
const FINAL_CLOSE_STATUS: Record<number, ConnStatus> = { [RoomCloseCode.NOT_FOUND]: "not-found", [RoomCloseCode.KICKED]: "kicked", [RoomCloseCode.REPLACED]: "replaced" };

function sendIfOpen(ws: PartySocket | null, msg: ClientMessage) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

/** Connect to a room as a player (role "player") or as the read-only stage screen. */
export function useRoomConnection(code: string, role: "player" | "stage"): RoomApi {
  const [view, setView] = useState<View | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [offset, setOffset] = useState(0);
  const socketRef = useRef<PartySocket | null>(null);
  const eventListeners = useRef(new Set<(e: GameEvent) => void>());
  const errorListeners = useRef(new Set<(e: RoomError) => void>());

  useEffect(() => {
    const ws = new PartySocket({ host: window.location.host, party: "room", room: code, query: role === "stage" ? { role: "stage" } : {} });
    socketRef.current = ws;
    let stopped = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const ping = () => sendIfOpen(ws, { type: "ping", t: Date.now() });
    const stop = (final: ConnStatus) => {
      stopped = true;
      setStatus(final);
      ws.close();
    };

    ws.addEventListener("open", () => {
      setStatus("open");
      if (role === "player") void playerReady().then(() => sendIfOpen(ws, joinMessage()));
      ping();
      clearInterval(pingTimer);
      pingTimer = setInterval(ping, PING_INTERVAL_MS);
    });

    ws.addEventListener("message", (e: MessageEvent) => {
      const msg = parseJson(e.data as string) as ServerMessage | undefined;
      if (msg === undefined) return;
      if (msg.type === "view") setView(msg.view);
      else if (msg.type === "pong") setOffset(clockOffset(msg.t, msg.serverNow));
      else if (msg.type === "event") eventListeners.current.forEach((fn) => fn(msg.event));
      else if (msg.type === "error") {
        if (msg.code === "ROOM_NOT_FOUND") stop("not-found");
        errorListeners.current.forEach((fn) => fn(msg));
      }
    });

    ws.addEventListener("close", (e: CloseEvent) => {
      if (stopped) return;
      const final = FINAL_CLOSE_STATUS[e.code];
      if (final) stop(final);
      else setStatus("reconnecting");
    });

    return () => {
      stopped = true;
      clearInterval(pingTimer);
      ws.close();
      socketRef.current = null;
    };
  }, [code, role]);

  const send = useCallback((msg: ClientMessage) => sendIfOpen(socketRef.current, msg), []);
  const onEvent = useCallback((fn: (e: GameEvent) => void) => {
    eventListeners.current.add(fn);
    return () => void eventListeners.current.delete(fn);
  }, []);
  const onError = useCallback((fn: (e: RoomError) => void) => {
    errorListeners.current.add(fn);
    return () => void errorListeners.current.delete(fn);
  }, []);

  return useMemo(() => ({ view, status, offset, send, onEvent, onError }), [view, status, offset, send, onEvent, onError]);
}

function joinMessage(): ClientMessage {
  const identity = getIdentity();
  return { type: "join", token: identity.token, name: identity.name || UNNAMED_PLAYER, avatar: identity.avatar };
}

/** How far the server's clock is ahead of this one, from a ping sent at `sentAt` (half the round trip each way). */
function clockOffset(sentAt: number, serverNow: number): number {
  const now = Date.now();
  return serverNow + (now - sentAt) / 2 - now;
}

export const RoomContext = createContext<RoomApi | null>(null);

export function useRoom(): RoomApi & { view: View } {
  const ctx = useContext(RoomContext);
  if (!ctx || !ctx.view) throw new Error("useRoom outside a connected room");
  return ctx as RoomApi & { view: View };
}

/** Subscribe to game events from inside a room screen. */
export function useGameEvent(fn: (e: GameEvent) => void) {
  const { onEvent } = useRoom();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onEvent((e) => ref.current(e)), [onEvent]);
}

/** What this player may do in the room right now. */
export function roomRoles(view: View) {
  const isHost = view.hostId === view.me;
  const inGame = view.phase !== "lobby" && view.phase !== "final";
  // A race runs on one clock: no Next, no skipping, settings locked (the reducer refuses them).
  const race = !!view.race;
  const canPause = isHost && inGame && (view.deadline !== null || !!view.paused);
  return { isHost, inGame, race, canPause };
}
