import { type ClientMessage, type EntryResult, type KickedEvent, parseJson, RoomCloseCode, ROUND_REVEAL_MS, type RoundsView, type ServerMessage, SOCKET_ROLE_PARAM, SocketRole } from "@initle/core/client";
import PartySocket from "partysocket";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getIdentity } from "../../shared/player/identity";
import { playerReady } from "../../shared/player/player";
import { createEntryRequests, createReportRequests } from "./room-requests";
import { clockOffset } from "../../shared/time/time";

export type ConnStatus = "connecting" | "open" | "reconnecting" | "not-found" | "kicked" | "replaced";
type RoomError = { code: string; message: string };

export type RoomApi = {
  view: RoundsView | null;
  status: ConnStatus;
  offset: number;
  /** False when the socket isn't open: nothing was sent. */
  send: (msg: ClientMessage) => boolean;
  /** Sends an entry for the round being played; resolves with what became of it. */
  checkEntry: (text: string) => Promise<EntryResult>;
  /** Reports the entry `receipt` names from the reveal; resolves once the room has queued it. */
  reportEntry: (receipt: string) => Promise<void>;
  onEvent: (fn: (e: KickedEvent) => void) => () => void;
  onError: (fn: (e: RoomError) => void) => () => void;
};

const PING_INTERVAL_MS = 15_000;
/** Shown until the player picks a name. */
const UNNAMED_PLAYER = "Player";
/** Close codes the room ends a socket with for good; the socket then stays closed. */
const FINAL_CLOSE_STATUS: Record<number, ConnStatus> = { [RoomCloseCode.NOT_FOUND]: "not-found", [RoomCloseCode.KICKED]: "kicked", [RoomCloseCode.REPLACED]: "replaced" };

function sendIfOpen(ws: PartySocket | null, msg: ClientMessage): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

/** Connect to a room as a player or as the read-only stage screen. */
export function useRoomConnection(code: string, role: SocketRole): RoomApi {
  const [view, setView] = useState<RoundsView | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [offset, setOffset] = useState(0);
  const socketRef = useRef<PartySocket | null>(null);
  const eventListeners = useRef(new Set<(e: KickedEvent) => void>());
  const [entryRequests] = useState(createEntryRequests);
  const [reportRequests] = useState(createReportRequests);
  const errorListeners = useRef(new Set<(e: RoomError) => void>());

  useEffect(() => {
    const ws = new PartySocket({ host: window.location.host, party: "room", room: code, query: role === SocketRole.STAGE ? { [SOCKET_ROLE_PARAM]: role } : {} });
    socketRef.current = ws;
    let stopped = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const ping = () => sendIfOpen(ws, { type: "ping", t: Date.now() });
    const stop = (final: ConnStatus) => {
      stopped = true;
      setStatus(final);
      ws.close();
    };

    let isWaitingForLobby = false;
    const join = () => void playerReady().then(() => sendIfOpen(ws, joinMessage()));
    ws.addEventListener("open", () => {
      setStatus("open");
      if (role === SocketRole.PLAYER) join();
      ping();
      clearInterval(pingTimer);
      pingTimer = setInterval(ping, PING_INTERVAL_MS);
    });

    ws.addEventListener("message", (e: MessageEvent) => {
      const msg = parseJson(e.data as string) as ServerMessage | undefined;
      if (msg === undefined) return;
      if (msg.type === "view") {
        setView(msg.view);
        // Turned away while a game was on: the room shows it as it does the stage screen, and takes the seat once it is over.
        if (isWaitingForLobby && msg.view.phase === "lobby") {
          isWaitingForLobby = false;
          join();
        }
      } else if (msg.type === "entry-result" || msg.type === "entry-refused") entryRequests.settle(msg);
      else if (msg.type === "report-accepted" || msg.type === "report-refused") reportRequests.settle(msg);
      else if (msg.type === "pong") setOffset(clockOffset(msg.t, msg.serverNow));
      else if (msg.type === "event") eventListeners.current.forEach((fn) => fn(msg.event));
      else if (msg.type === "error") {
        if (msg.code === "ROOM_NOT_FOUND") stop("not-found");
        if (msg.code === "GAME_IN_PROGRESS") isWaitingForLobby = true;
        errorListeners.current.forEach((fn) => fn(msg));
      }
    });

    ws.addEventListener("close", (e: CloseEvent) => {
      entryRequests.failAll();
      reportRequests.failAll();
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
  }, [code, role, entryRequests, reportRequests]);

  const send = useCallback((msg: ClientMessage) => sendIfOpen(socketRef.current, msg), []);
  const checkEntry = useCallback((text: string) => entryRequests.check(text, (msg) => sendIfOpen(socketRef.current, msg)), [entryRequests]);
  const reportEntry = useCallback((receipt: string) => reportRequests.report(receipt, (msg) => sendIfOpen(socketRef.current, msg)), [reportRequests]);
  const onEvent = useCallback((fn: (e: KickedEvent) => void) => {
    eventListeners.current.add(fn);
    return () => void eventListeners.current.delete(fn);
  }, []);
  const onError = useCallback((fn: (e: RoomError) => void) => {
    errorListeners.current.add(fn);
    return () => void errorListeners.current.delete(fn);
  }, []);

  return useMemo(
    () => ({ view, status, offset, send, checkEntry, reportEntry, onEvent, onError }),
    [view, status, offset, send, checkEntry, reportEntry, onEvent, onError],
  );
}

function joinMessage(): ClientMessage {
  const identity = getIdentity();
  return { type: "join", token: identity.token, name: identity.name || UNNAMED_PLAYER, avatar: identity.avatar };
}

export const RoomContext = createContext<RoomApi | null>(null);

export function useRoom(): RoomApi & { view: RoundsView } {
  const ctx = useContext(RoomContext);
  if (!ctx || !ctx.view) throw new Error("useRoom outside a connected room");
  return ctx as RoomApi & { view: RoundsView };
}

/** What this player may do in the room right now. */
export function roomRoles(view: RoundsView) {
  const isHost = view.hostId === view.me;
  const inGame = view.phase === "round" || view.phase === "reveal";
  const canPause = isHost && inGame && (view.deadline !== null || !!view.paused);
  return { isHost, inGame, canPause };
}

/** The full length of the phase the room's clock is timing: a round runs the length the host picked, its reveal a fixed time. */
export const timedPhaseMs = (view: RoundsView): number => (view.phase === "round" ? view.settings.roundMs : ROUND_REVEAL_MS);
