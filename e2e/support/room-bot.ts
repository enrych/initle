// A room seat over a plain WebSocket: a bot that joins a room and reads the views the Room sends it.
import { SOCKET_ROLE_PARAM, SocketRole, type ClientMessage, type RoundsEvent, type RoundsView, type ServerMessage } from "@initle/core";
import { expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { apiClient, AVATAR, CLIENT_IP_HEADER, newClientIp, newToken, okBody } from "./api";

type ServerError = Extract<ServerMessage, { type: "error" }>;

/** Node's WebSocket as a client of its own: every socket has its own client IP, unless it is given one to share. */
export class ClientSocket extends WebSocket {
  constructor(url: string, clientIp = newClientIp()) {
    // Node's (undici's) WebSocket takes headers in its second argument, which the DOM type doesn't declare.
    super(url, { headers: { [CLIENT_IP_HEADER]: clientIp } } as unknown as string[]);
  }
}

export type RoomBot = {
  name: string;
  /** The latest view the Room sent this seat. */
  view: () => RoundsView;
  events: RoundsEvent[];
  errors: ServerError[];
  /** Every message received, as sent. */
  received: string[];
  send: (message: ClientMessage | Record<string, unknown>) => void;
  /** Waits until the latest view satisfies `isReady`. */
  waitForView: (isReady: (view: RoundsView) => unknown, what: string, timeout?: number) => Promise<RoundsView>;
  isOpen: () => boolean;
  close: () => void;
};

const ROOM_PATH = "/parties/room/";
const roomUrl = (baseURL: string, code: string) => `${baseURL.replace(/^http/, "ws")}${ROOM_PATH}${code}`;
/** The query a stage screen (TV) connects with: it sees every view, as no seat. */
const STAGE_QUERY = `?${SOCKET_ROLE_PARAM}=${SocketRole.STAGE}`;

/** Opens a socket to room `code` without joining: a player who hasn't taken a seat yet. */
export const openRoom = (baseURL: string, code: string, name: string, clientIp?: string) => openSocket(roomUrl(baseURL, code), name, clientIp);

/** The room's stage screen: no seat, every view and event the room shows everyone. */
export const openStage = (baseURL: string, code: string, clientIp?: string) => openSocket(roomUrl(baseURL, code) + STAGE_QUERY, "stage", clientIp);

/**
 * A socket's connect to room `code` from `clientIp` in `role`, hung up at once: the status the Worker answers the
 * upgrade with (101 when the socket opens). A WebSocket only says that it failed, never the status it was refused with.
 */
export function socketConnectStatus(baseURL: string, code: string, role: SocketRole, clientIp: string): Promise<number> {
  const headers = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": randomBytes(16).toString("base64"), [CLIENT_IP_HEADER]: clientIp };
  return new Promise((resolve, reject) => {
    const connect = request(`${baseURL}${ROOM_PATH}${code}${role === SocketRole.STAGE ? STAGE_QUERY : ""}`, { headers });
    connect.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode!);
    });
    connect.on("response", (res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    connect.on("error", reject);
    connect.end();
  });
}

async function openSocket(url: string, name: string, clientIp?: string): Promise<RoomBot> {
  const socket = new ClientSocket(url, clientIp);
  let latest: RoundsView | null = null;
  const bot: RoomBot = {
    name,
    view: () => latest!,
    events: [],
    errors: [],
    received: [],
    send: (message) => socket.send(JSON.stringify(message)),
    waitForView: async (isReady, what, timeout = 15_000) => {
      await expect.poll(() => latest !== null && !!isReady(latest), { message: `${name}: ${what}`, timeout }).toBe(true);
      return latest!;
    },
    isOpen: () => socket.readyState === WebSocket.OPEN,
    close: () => socket.close(),
  };
  socket.addEventListener("message", (e) => {
    const text = String(e.data);
    bot.received.push(text);
    const message = JSON.parse(text) as ServerMessage;
    if (message.type === "view") latest = message.view;
    if (message.type === "event") bot.events.push(message.event);
    if (message.type === "error") bot.errors.push(message);
  });
  await new Promise((opened, failed) => {
    socket.addEventListener("open", opened);
    socket.addEventListener("error", failed);
  });
  return bot;
}

/** A bot seated in room `code` as the holder of `token`: resolves once the Room has seated it. */
export async function joinRoom(baseURL: string, code: string, { name, token, avatar = AVATAR, clientIp }: { name: string; token: string; avatar?: string; clientIp?: string }) {
  const bot = await openRoom(baseURL, code, name, clientIp);
  bot.send({ type: "join", token, name, avatar });
  await bot.waitForView((view) => view.me, `join ${code}`);
  return bot;
}

/** Bots seated in a new room, in order: the first is the host. */
export async function seatBots(baseURL: string, names: string[]) {
  const { code } = okBody(await apiClient(baseURL).post("/api/rooms"), "create a room");
  const bots: RoomBot[] = [];
  for (const name of names) bots.push(await joinRoom(baseURL, code, { name, token: newToken() }));
  return bots;
}

/** The seat of the bot itself in its latest view. */
export const ownSeat = (bot: RoomBot) => bot.view().players.find((player) => player.id === bot.view().me);
