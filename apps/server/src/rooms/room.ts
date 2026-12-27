import {
  CONFIG,
  emojiAvatar,
  idleTtlMs,
  initialRoundsRoom,
  parseClientMessage,
  reduceRounds,
  RoomCloseCode,
  toRoundsView,
  type ClientMessage,
  type InviteTarget,
  type ReduceError,
  type RoomStatus,
  type RoundsAction,
  type RoundsEvent,
  type RoundsRoom,
  type SeatAccount,
  type ServerMessage,
} from "@initle/core";
import { Server, type Connection, type ConnectionContext } from "partyserver";
import { logFailure } from "../platform/log";
import { avatarOf } from "../players/avatar";
import { type Player, isDeviceToken } from "../players/player";
import { findPlayer } from "../players/player-repo";
import { seatToken } from "./seat-tokens";
import { socketRole } from "./socket-role";

type ConnState = { role: "player"; playerId: string } | { role: "stage" } | { role: "pending" };

/**
 * Where the room is saved. Not "room": that key holds the rooms the game before this one saved, in another shape.
 * They are never read, and go when their idle alarm clears the storage.
 */
const STORAGE_KEY = "rounds-room";
/** Messages per socket per window: 3 a second, bursts included. Pings come every 15 s; this caps a flood of joins or bad messages. */
export const SOCKET_LIMIT = 30;
export const SOCKET_WINDOW_MS = 10_000;
/** Length of a seat id offered to the reducer. */
const SEAT_ID_LENGTH = 12;

type JoinMessage = Extract<ClientMessage, { type: "join" }>;

/**
 * One Durable Object per room code. Holds the authoritative game state, runs the pure reducer from
 * @initle/core, persists after every change (so hibernation/eviction is safe) and pushes a
 * per-player view to every socket.
 */
export class Room extends Server<Env> {
  static options = { hibernate: true };

  // Set by onStart, which partyserver runs before any message, alarm or RPC reaches this room.
  private state!: RoundsRoom;

  onStart() {
    return this.runHandler("Room start failed", () => this.loadState());
  }

  onConnect(conn: Connection<ConnState>, ctx: ConnectionContext) {
    return this.runHandler("Room connect failed", async () => this.admit(conn, ctx));
  }

  onMessage(conn: Connection<ConnState>, raw: string | ArrayBuffer | ArrayBufferView) {
    return this.runHandler("Room message failed", () => this.readMessage(conn, raw));
  }

  onClose(conn: Connection<ConnState>) {
    return this.runHandler("Room close failed", () => this.releaseConnection(conn));
  }

  onAlarm() {
    return this.runHandler("Room alarm failed", () => this.runTimers());
  }

  // partyserver and the runtime print what a handler throws as it is: a failed query's message holds its parameters.
  // The failure goes through the log owner, and what is rethrown (so partyserver and the runtime still see a failure,
  // and an alarm is retried) carries only the label.
  private async runHandler(label: string, handler: () => Promise<void>): Promise<void> {
    try {
      await handler();
    } catch (e) {
      logFailure(label, e);
      throw new Error(label);
    }
  }

  private async loadState() {
    const saved = await this.ctx.storage.get<{ room: RoundsRoom }>(STORAGE_KEY);
    this.state = saved?.room ?? initialRoundsRoom(this.name);
  }

  /**
   * RPC from the Worker: mark this code as a real room. Returns false if it already existed.
   * With an owner account, that account's seat hosts; `invites` are recorded before anyone has a seat.
   */
  async create(code: string, ownerAccountId?: string, invites?: InviteTarget[]): Promise<boolean> {
    if (this.state.created) return false;
    await this.apply({ type: "create", code, ownerAccountId, invites });
    return true;
  }

  /**
   * RPC: a seated player (by token) invites friends. `inviter` is the account the Worker verified for that token.
   * Returns the invite ids actually recorded.
   */
  async addInvites(inviterToken: string, list: InviteTarget[], inviter?: SeatAccount): Promise<{ added: string[]; error?: string }> {
    const before = new Set(this.state.invites.map((i) => i.id));
    const err = await this.apply({ type: "invite", inviterToken: await seatToken(inviterToken), list, inviter });
    if (err) return { added: [], error: err.message };
    const ids = new Set(list.map((t) => t.id));
    return { added: this.state.invites.filter((i) => ids.has(i.id) && !before.has(i.id)).map((i) => i.id) };
  }

  /** RPC: an invitee answered. Tells the Worker who invited them and whether that seat is online (for the "X is in" push). */
  async setInviteStatus(inviteId: string, status: "accepted" | "declined"): Promise<{ inviterAccountId: string | null; inviterConnected: boolean }> {
    await this.apply({ type: "invite-status", inviteId, status });
    const inviterAccountId = this.state.invites.find((i) => i.id === inviteId)?.inviterAccountId ?? null;
    const seat = inviterAccountId ? this.state.order.map((id) => this.state.players[id]!).find((p) => p.accountId === inviterAccountId) : undefined;
    return { inviterAccountId, inviterConnected: !!seat?.connected };
  }

  /** RPC: lightweight status for the join screen. */
  async status(): Promise<RoomStatus> {
    if (!this.state.created) return { exists: false };
    return { exists: true, phase: this.state.phase, players: this.state.order.length, full: this.state.order.length >= CONFIG.MAX_PLAYERS };
  }

  /** Each socket's message count in its current window (SOCKET_LIMIT). In memory: hibernation only follows quiet. */
  private rates = new Map<string, { start: number; n: number }>();

  private admit(conn: Connection<ConnState>, ctx: ConnectionContext) {
    if (!this.state.created) {
      this.sendTo(conn, { type: "error", code: "ROOM_NOT_FOUND", message: "That room doesn't exist." });
      conn.close(RoomCloseCode.NOT_FOUND, "room not found");
      return;
    }
    if (socketRole(ctx.request) === "stage") {
      conn.setState({ role: "stage" });
      this.sendTo(conn, { type: "view", view: toRoundsView(this.state, null, Date.now()) });
    } else {
      conn.setState({ role: "pending" });
    }
  }

  private async readMessage(conn: Connection<ConnState>, raw: string | ArrayBuffer | ArrayBufferView) {
    if (typeof raw !== "string") return;
    const now = Date.now();
    if (this.isOverSocketLimit(conn, now)) return;
    const msg = parseClientMessage(raw);
    if (!msg) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Invalid message." });
    if (msg.type === "ping") return this.sendTo(conn, { type: "pong", t: msg.t, serverNow: now });
    if (msg.type === "join") return this.join(conn, msg);

    const st = conn.state;
    if (!st || st.role !== "player") return this.sendTo(conn, { type: "error", code: "UNKNOWN_PLAYER", message: "Join the room first." });
    // TODO(#193): `start` (draw the game's initials) and a player's entries (check each against the names index).
    await this.apply({ ...msg, playerId: st.playerId }, conn);
  }

  /** Counts the message; over SOCKET_LIMIT in the window: one error, then the rest of the window is dropped. */
  private isOverSocketLimit(conn: Connection<ConnState>, now: number): boolean {
    let rate = this.rates.get(conn.id);
    if (!rate || now - rate.start >= SOCKET_WINDOW_MS) this.rates.set(conn.id, (rate = { start: now, n: 0 }));
    if (++rate.n <= SOCKET_LIMIT) return false;
    if (rate.n === SOCKET_LIMIT + 1) this.sendTo(conn, { type: "error", code: "RATE_LIMITED", message: "Slow down." });
    return true;
  }

  /** Seat this socket (a new seat, or the token's own again) and close any older socket of the same seat. */
  private async join(conn: Connection<ConnState>, msg: JoinMessage) {
    // The seat's account and photo come only from our own lookup of the token, never from the message.
    const player = await this.findPlayerOfToken(msg.token);
    const account = player && { accountId: player.account_id, friendId: player.friend_code };
    // The emoji is the one this device picked, as the name is: its player may not have saved it yet.
    const avatar = player ? avatarOf({ ...player, emoji: msg.avatar }) : emojiAvatar(msg.avatar);
    const token = await seatToken(msg.token);
    const existing = this.seatOf(token);
    const current = conn.state?.role === "player" ? conn.state.playerId : null;
    // A socket is one seat: it can re-join as itself, but never switch identities (no phantom players).
    if (current && current !== existing) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Already joined as another player." });
    const offeredId = existing ?? crypto.randomUUID().slice(0, SEAT_ID_LENGTH);
    const err = await this.apply({ type: "join", playerId: offeredId, token, name: msg.name, avatar, account }, conn);
    if (err) return;
    // The reducer may seat an account on its existing seat (another device), not the id we offered.
    const playerId = this.seatOf(token);
    if (!playerId) return;
    this.closeOtherSockets(conn, playerId);
    conn.setState({ role: "player", playerId });
    this.broadcastViews();
  }

  /** The seat holding this (hashed) token. */
  private seatOf(token: string): string | undefined {
    return this.state.order.find((id) => this.state.players[id]!.token === token);
  }

  /** One live socket per player: close any older tab or device for the same seat. */
  private closeOtherSockets(conn: Connection<ConnState>, playerId: string) {
    for (const other of this.getConnections<ConnState>()) {
      if (other.id !== conn.id && other.state?.role === "player" && other.state.playerId === playerId) {
        other.setState({ role: "pending" });
        other.close(RoomCloseCode.REPLACED, "opened in another tab");
      }
    }
  }

  private async releaseConnection(conn: Connection<ConnState>) {
    this.rates.delete(conn.id);
    const st = conn.state;
    if (!st || st.role !== "player") return;
    const stillHere = [...this.getConnections<ConnState>()].some(
      (c) => c.id !== conn.id && c.state?.role === "player" && c.state.playerId === st.playerId,
    );
    if (!stillHere) await this.apply({ type: "leave", playerId: st.playerId });
  }

  private async runTimers() {
    const now = Date.now();
    const anyone = [...this.getConnections()].length > 0;
    if (this.state.deadline !== null && now >= this.state.deadline) {
      // TODO(#193): a round's deadline ends it with `round-end`; `tick` only moves a reveal on.
      await this.apply({ type: "tick" });
      await this.schedule();
      return;
    }
    if (!anyone && this.state.deadline === null) {
      // Idle room: forget it entirely so the code can be reused.
      await this.ctx.storage.deleteAll();
      this.state = initialRoundsRoom(this.name);
      return;
    }
    await this.schedule();
  }

  /** Run an action through the reducer; persist, reschedule and broadcast if anything changed. Returns the reducer's error, if any. */
  private async apply(action: RoundsAction, from?: Connection<ConnState>): Promise<ReduceError | null> {
    const before = this.state;
    // TEST_TIME_SCALE (tests only, never in wrangler.jsonc) divides every room timer; unset in production.
    const result = reduceRounds(before, action, Date.now(), { timeScale: Number(this.env.TEST_TIME_SCALE) || 1 });
    if (result.error && from) this.sendTo(from, { type: "error", code: result.error.code, message: result.error.message });
    for (const event of result.events) this.dispatchEvent(event);
    if (result.state !== before) {
      this.state = result.state;
      await this.persist();
      await this.schedule();
      this.broadcastViews();
    }
    return result.error ?? null;
  }

  /**
   * The player behind a device token. Rooms never create players: only the
   * HTTP path does (GET /api/me, which the client awaits before joining, with its per-IP new-player limit and
   * maintenance gate). A token with no player yet (over that limit, in maintenance, or /api/me too slow) sits as a
   * guest, exactly as over the limit. Null then, for a malformed token, or if D1 can't answer. Lowercased like readToken.
   */
  private async findPlayerOfToken(raw: string): Promise<Player | null> {
    const token = raw.toLowerCase();
    if (!isDeviceToken(token)) return null;
    try {
      return await findPlayer(this.env.DB, token);
    } catch (e) {
      logFailure("findPlayerOfToken failed", e);
      return null;
    }
  }

  // partyserver's default onException and onError print the error raw, with a failed query's parameters, the room
  // code and the connection id. The labels leave both ids out: `this.name` can itself throw inside an error hook.
  onException(error: unknown) {
    logFailure("Room handler failed", error);
  }

  onError(_conn: Connection, error: unknown) {
    logFailure("Room socket failed", error);
  }

  /** An event goes to the one player it is for; a kick to everyone, and it closes the kicked player's sockets. */
  private dispatchEvent(event: RoundsEvent) {
    const msg = JSON.stringify({ type: "event", event } satisfies ServerMessage);
    if (event.type !== "kicked") {
      for (const c of this.getConnections<ConnState>()) if (c.state?.role === "player" && c.state.playerId === event.to) c.send(msg);
      return;
    }
    for (const c of this.getConnections<ConnState>()) {
      if (c.state?.role === "player" && c.state.playerId === event.playerId) {
        c.send(msg);
        c.setState({ role: "pending" });
        c.close(RoomCloseCode.KICKED, "removed by host");
      }
    }
    this.broadcast(msg);
  }

  private broadcastViews() {
    const now = Date.now();
    const cache = new Map<string | null, string>();
    for (const conn of this.getConnections<ConnState>()) {
      const st = conn.state;
      if (!st || st.role === "pending") continue;
      const me = st.role === "player" ? st.playerId : null;
      let payload = cache.get(me);
      if (!payload) {
        payload = JSON.stringify({ type: "view", view: toRoundsView(this.state, me, now) } satisfies ServerMessage);
        cache.set(me, payload);
      }
      conn.send(payload);
    }
  }

  private sendTo(conn: Connection, msg: ServerMessage) {
    conn.send(JSON.stringify(msg));
  }

  private async persist() {
    await this.ctx.storage.put(STORAGE_KEY, { room: this.state });
  }

  private async schedule() {
    const at = this.state.deadline ?? Date.now() + idleTtlMs(this.state.phase);
    await this.ctx.storage.setAlarm(at);
  }
}
