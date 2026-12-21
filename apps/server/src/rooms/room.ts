import {
  AVATARS,
  CONFIG,
  idleTtlMs,
  initialRoom,
  parseClientMessage,
  RACE,
  containsBlocked,
  racePool,
  randomUint32,
  reduce,
  restoreRoom,
  toView,
  type Action,
  type ClientMessage,
  type GameEvent,
  type InviteTarget,
  type Item,
  type ReduceError,
  type ReduceResult,
  type Room as RoomState,
  type SeatAccount,
  type ServerMessage,
} from "@initle/core";
import { Server, type Connection, type ConnectionContext } from "partyserver";
import { randomPuzzles } from "../catalogue/draw";
import { getPuzzles } from "../catalogue/puzzles";
import { isDeviceToken } from "../players/player";
import { findPlayer } from "../players/player-repo";
import { seatToken, withHashedSeatTokens } from "./seat-tokens";

type ConnState = { role: "player"; playerId: string } | { role: "stage" } | { role: "pending" };

const STORAGE_KEY = "room";
/** Puzzles drawn per Classic game: enough for the maximum round count plus headroom for mid-game changes. */
const POOL_SIZE = CONFIG.ROUNDS_MAX * 2;
/**
 * Messages per socket per window: 3 a second, bursts included. Play needs far less (guesses are held to
 * 3 per 5 s by the reducer, pings come every 15 s); this caps a flood of reactions, joins or bad messages.
 */
export const SOCKET_LIMIT = 30;
export const SOCKET_WINDOW_MS = 10_000;
/** Length of a seat id offered to the reducer. */
const SEAT_ID_LENGTH = 12;
/** WebSocket close codes this room sends. */
const CLOSE = { REPLACED: 4001, KICKED: 4003, NOT_FOUND: 4004 } as const;

/** The join screen's view of a room, and the invite notification's game line. */
export type RoomStatus = Awaited<ReturnType<Room["status"]>>;
type JoinMessage = Extract<ClientMessage, { type: "join" }>;
type SettingsMessage = Extract<ClientMessage, { type: "settings" }>;

/**
 * One Durable Object per room code. Holds the authoritative game state, runs the pure reducer from
 * @initle/core, persists after every change (so hibernation/eviction is safe) and pushes a
 * per-player view to every socket.
 */
export class Room extends Server<Env> {
  static options = { hibernate: true };

  private state: RoomState = initialRoom();

  async onStart() {
    const saved = await this.ctx.storage.get<{ room: RoomState }>(STORAGE_KEY);
    const room = saved && restoreRoom(saved.room, this.name);
    if (saved && !room) {
      // Saved in a format this version no longer reads (restoreRoom): forget it, as an idle room is forgotten.
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
    }
    this.state = room ?? initialRoom(this.name);
    await this.hashSavedTokens();
    await this.fillRaceItems();
  }

  /** A room saved with raw device tokens keeps only their hashes from now on. */
  private async hashSavedTokens() {
    const hashed = await withHashedSeatTokens(this.state);
    if (!hashed) return;
    this.state = hashed;
    await this.persist();
  }

  /**
   * A race saved before it kept its puzzles looked each one up in the catalogue: fetch its pool's puzzles once, by
   * id. (Saved before its pool was frozen: a fresh draw from its packs.) D1 trouble: logged, and tried
   * again on the next action, so the room stays up.
   */
  private async fillRaceItems() {
    const race = this.state.race;
    if (!race || race.items) return;
    try {
      const items = race.pool
        ? await getPuzzles(this.env.DB, race.pool)
        : ((await randomPuzzles(this.env.DB, race.packs, RACE.POOL_SIZE))?.items ?? []);
      race.pool ??= racePool(items, this.state.settings.family);
      race.items = items;
    } catch (e) {
      console.error("Loading an older race's puzzles failed", e);
    }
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
    const inviterAccountId = this.state.invites.find((i) => i.id === inviteId)?.inviterAccountId || null;
    const seat = inviterAccountId ? this.state.order.map((id) => this.state.players[id]!).find((p) => p.accountId === inviterAccountId) : undefined;
    return { inviterAccountId, inviterConnected: !!seat?.connected };
  }

  /** RPC: lightweight status for the join screen. */
  async status() {
    return {
      exists: this.state.created,
      phase: this.state.phase,
      players: this.state.order.length,
      full: this.state.order.length >= CONFIG.MAX_PLAYERS,
      // For the invite notification's "Race · 2 min · …" / "Classic · 8 rounds" line.
      mode: this.state.settings.mode,
      raceMs: this.state.settings.raceMs,
      rounds: this.state.settings.rounds,
      packs: this.state.settings.packs,
    };
  }

  /** Each socket's message count in its current window (SOCKET_LIMIT). In memory: hibernation only follows quiet. */
  private rates = new Map<string, { start: number; n: number }>();

  onConnect(conn: Connection<ConnState>, ctx: ConnectionContext) {
    const role = new URL(ctx.request.url).searchParams.get("role");
    if (!this.state.created) {
      this.sendTo(conn, { type: "error", code: "ROOM_NOT_FOUND", message: "That room doesn't exist." });
      conn.close(CLOSE.NOT_FOUND, "room not found");
      return;
    }
    if (role === "stage") {
      conn.setState({ role: "stage" });
      this.sendTo(conn, { type: "view", view: toView(this.state, "", Date.now()) });
    } else {
      conn.setState({ role: "pending" });
    }
  }

  async onMessage(conn: Connection<ConnState>, raw: string | ArrayBuffer | ArrayBufferView) {
    if (typeof raw !== "string") return;
    const now = Date.now();
    if (this.isOverSocketLimit(conn, now)) return;
    const msg = parseClientMessage(raw);
    if (!msg) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Invalid message." });
    if (msg.type === "ping") return this.sendTo(conn, { type: "pong", t: msg.t, serverNow: now });
    if (msg.type === "join") return this.join(conn, msg);

    const st = conn.state;
    if (!st || st.role !== "player") return this.sendTo(conn, { type: "error", code: "UNKNOWN_PLAYER", message: "Join the room first." });
    const playerId = st.playerId;
    switch (msg.type) {
      case "settings":
        return this.changeSettings(conn, playerId, msg);
      case "start":
        return this.startGame(conn, playerId);
      case "guess":
      case "fake":
      case "vote":
      case "react":
      case "hide":
      case "kick":
      case "race":
        return void (await this.apply({ ...msg, playerId } as Action, conn));
      case "skip":
      case "again":
      case "pause":
      case "resume":
      case "next":
      case "end":
        return void (await this.apply({ type: msg.type, playerId }, conn));
      case "host":
        return void (await this.apply({ type: "host", playerId, target: msg.target }, conn));
    }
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
    // The seat's account comes only from our own lookup of the token, never from the message.
    const account = await this.findSeatAccount(msg.token);
    const token = await seatToken(msg.token);
    const existing = this.seatOf(token);
    const current = conn.state?.role === "player" ? conn.state.playerId : null;
    // A socket is one seat: it can re-join as itself, but never switch identities (no phantom players).
    if (current && current !== existing) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Already joined as another player." });
    const avatar = (AVATARS as readonly string[]).includes(msg.avatar) ? msg.avatar : AVATARS[0];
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
        other.close(CLOSE.REPLACED, "opened in another tab");
      }
    }
  }

  /** Mid-game pack changes need fresh puzzles, minus the one being played; in the lobby, only the names. */
  private async changeSettings(conn: Connection<ConnState>, playerId: string, msg: SettingsMessage) {
    if (!msg.packs) return void (await this.apply({ ...msg, playerId, packNames: undefined, pool: undefined }, conn));
    const inGame = this.state.phase !== "lobby";
    const family = msg.family ?? this.state.settings.family;
    const playing = new Set(this.state.round ? [this.state.round.item.id] : []);
    const resolved = await this.drawPuzzles(msg.packs, inGame ? POOL_SIZE : 0, family, playing);
    if (resolved === "failed") return this.tryAgain(conn);
    if (!resolved) return this.sendTo(conn, { type: "error", code: "UNKNOWN_PACK", message: "One of those packs doesn't exist." });
    await this.apply({ ...msg, playerId, packNames: resolved.names, pool: inGame ? resolved.items : undefined }, conn);
  }

  /** The host starts: a random draw from the packs (a race keeps its draw whole and freezes the ids as its pool). */
  private async startGame(conn: Connection<ConnState>, playerId: string) {
    if (this.state.hostId !== playerId) return this.sendTo(conn, { type: "error", code: "NOT_HOST", message: "Only the host can start." });
    const race = this.state.settings.mode === "race";
    const resolved = await this.drawPuzzles(this.state.settings.packs, race ? RACE.POOL_SIZE : POOL_SIZE, this.state.settings.family);
    if (resolved === "failed") return this.tryAgain(conn);
    await this.apply({ type: "start", playerId, items: resolved?.items ?? [], seed: randomUint32(), packNames: resolved?.names }, conn);
  }

  async onClose(conn: Connection<ConnState>) {
    this.rates.delete(conn.id);
    const st = conn.state;
    if (!st || st.role !== "player") return;
    const stillHere = [...this.getConnections<ConnState>()].some(
      (c) => c.id !== conn.id && c.state?.role === "player" && c.state.playerId === st.playerId,
    );
    if (!stillHere) await this.apply({ type: "leave", playerId: st.playerId });
  }

  async onAlarm() {
    const now = Date.now();
    const anyone = [...this.getConnections()].length > 0;
    if (this.state.deadline !== null && now >= this.state.deadline) {
      await this.apply({ type: "tick" });
      await this.schedule();
      return;
    }
    if (!anyone && this.state.deadline === null) {
      // Idle room: forget it entirely so the code can be reused.
      await this.ctx.storage.deleteAll();
      this.state = initialRoom(this.name);
      return;
    }
    await this.schedule();
  }

  /** Run an action through the reducer; persist, reschedule and broadcast if anything changed. Returns the reducer's error, if any. */
  private async apply(action: Action, from?: Connection<ConnState>): Promise<ReduceError | null> {
    // The game's puzzles are all in the state (Classic's pool, a race's items): nothing here reads the catalogue,
    // but for an older race whose puzzles couldn't be loaded when the room woke up.
    await this.fillRaceItems();
    const before = this.state;
    // TEST_TIME_SCALE (tests only, never in wrangler.jsonc) divides every room timer; unset in production.
    const result: ReduceResult = reduce(before, action, Date.now(), { timeScale: Number(this.env.TEST_TIME_SCALE) || 1 });
    if (result.error) {
      if (from) this.sendTo(from, { type: "error", code: result.error.code, message: result.error.message });
      return result.error;
    }
    for (const event of result.events) this.dispatchEvent(event);
    if (result.state === before) return null;

    this.state = result.state;
    await this.persist();
    await this.schedule();
    this.broadcastViews();
    return null;
  }

  /**
   * The player behind a device token: friend code and private account id. Rooms never create players: only the
   * HTTP path does (GET /api/me, which the client awaits before joining, with its per-IP new-player limit and
   * maintenance gate). A token with no player yet (over that limit, in maintenance, or /api/me too slow) sits as a
   * guest, exactly as over the limit. Null then, for a malformed token, or if D1 can't answer. Lowercased like readToken.
   */
  private async findSeatAccount(raw: string): Promise<SeatAccount | null> {
    const token = raw.toLowerCase();
    if (!isDeviceToken(token)) return null;
    try {
      const p = await findPlayer(this.env.DB, token);
      return p ? { accountId: p.account_id, friendId: p.friend_code } : null;
    } catch (e) {
      console.error("findSeatAccount failed", e);
      return null;
    }
  }

  private dispatchEvent(event: GameEvent) {
    const msg = JSON.stringify({ type: "event", event } satisfies ServerMessage);
    if ("to" in event) {
      for (const c of this.getConnections<ConnState>()) if (c.state?.role === "player" && c.state.playerId === event.to) c.send(msg);
    } else if (event.type === "kicked") {
      for (const c of this.getConnections<ConnState>()) {
        if (c.state?.role === "player" && c.state.playerId === event.playerId) {
          c.send(msg);
          c.setState({ role: "pending" });
          c.close(CLOSE.KICKED, "removed by host");
        }
      }
      this.broadcast(msg);
    } else this.broadcast(msg);
  }

  private broadcastViews() {
    const now = Date.now();
    const cache = new Map<string, string>();
    for (const conn of this.getConnections<ConnState>()) {
      const st = conn.state;
      if (!st || st.role === "pending") continue;
      const me = st.role === "player" ? st.playerId : "";
      let payload = cache.get(me);
      if (!payload) {
        payload = JSON.stringify({ type: "view", view: toView(this.state, me, now) } satisfies ServerMessage);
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

  /**
   * `n` random puzzles of these packs (family-safe ones only in a family game, so it still gets `n`), drawn from D1 by
   * index when the game starts (catalogue/draw.ts randomPuzzles), with the pack names; null if a pack doesn't exist,
   * "failed" if D1 couldn't answer (logged). The game keeps them: the room never reads the catalogue during play.
   */
  private async drawPuzzles(
    ids: string[],
    n: number,
    family: boolean,
    exclude?: ReadonlySet<string>,
  ): Promise<{ names: Record<string, string>; items: Item[] } | null | "failed"> {
    try {
      return await randomPuzzles(this.env.DB, ids, n, { exclude, accept: family ? (i) => !containsBlocked(i.text) : undefined });
    } catch (e) {
      console.error("Drawing puzzles failed", e);
      return "failed";
    }
  }

  /** Puzzles couldn't be loaded: nothing changed, the room carries on. */
  private tryAgain(conn: Connection<ConnState>) {
    this.sendTo(conn, { type: "error", code: "TRY_AGAIN", message: "Couldn't load puzzles, try again." });
  }
}
