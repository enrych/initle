import {
  AVATARS,
  CONFIG,
  idleTtlMs,
  initialRoom,
  parseClientMessage,
  pickItems,
  racePool,
  reduce,
  legacyFriendCodes,
  needsAccountUpgrade,
  restoreRoom,
  toView,
  upgradeRoomAccounts,
  type Action,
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
import { track } from "./analytics";
import { getContent, packItems, packName } from "./content";
import { recordGame } from "./db";
import { newAccountGate } from "./limits";
import { writesPaused } from "./maintenance";
import { ensurePlayer, requestIp, validToken } from "./social";

type ConnState = { role: "player"; playerId: string } | { role: "stage" } | { role: "pending" };

const STORAGE_KEY = "room";
/** Puzzles drawn per game: enough for the maximum round count plus headroom for mid-game changes. */
const POOL_SIZE = CONFIG.ROUNDS_MAX * 2;
/**
 * Messages per socket per window (#20): 3 a second, bursts included. Play needs far less (guesses are held to
 * 3 per 5 s by the reducer, pings come every 15 s); this caps a flood of reactions, joins or bad messages.
 */
export const SOCKET_LIMIT = 30;
export const SOCKET_WINDOW_MS = 10_000;

/**
 * One Durable Object per room code. Holds the authoritative game state, runs the pure reducer from
 * @initle/core, persists after every change (so hibernation/eviction is safe) and pushes a
 * per-player view to every socket.
 */
export class Room extends Server<Env> {
  static options = { hibernate: true };

  private state: RoomState = initialRoom();
  private gameStartedAt = 0;

  async onStart() {
    const saved = await this.ctx.storage.get<{ room: RoomState; gameStartedAt: number }>(STORAGE_KEY);
    if (saved) {
      this.state = restoreRoom(saved.room, this.name);
      this.gameStartedAt = saved.gameStartedAt;
      // A race saved before its pool was frozen in the room (#31) draws from its packs' puzzles, as it did then.
      const race = this.state.race;
      if (race && !race.pool) race.pool = racePool(packItems(await getContent(this.env.DB), race.packs) ?? [], this.state.settings.family);
      if (needsAccountUpgrade(this.state)) await this.upgradeAccounts();
    } else {
      this.state = initialRoom(this.name);
    }
  }

  /**
   * Until M3 (#95): a room saved before M2 (#94) names its accounts by friend code. One D1 lookup turns them into
   * account ids, saved at once so it happens once. If D1 can't answer, the room plays on with those seats as guests
   * for now (a rejoin sets the seat's account again) and tries again on its next start.
   */
  private async upgradeAccounts() {
    const codes = legacyFriendCodes(this.state);
    try {
      const { results } = codes.length
        ? await this.env.DB.prepare(`SELECT friend_code, account_id FROM players WHERE friend_code IN (${codes.map(() => "?").join(", ")})`)
            .bind(...codes)
            .all<{ friend_code: string; account_id: string }>()
        : { results: [] };
      this.state = upgradeRoomAccounts(this.state, new Map(results.map((r) => [r.friend_code, r.account_id])));
      await this.persist();
    } catch (e) {
      console.error("Upgrading the room's accounts failed", e);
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
    const err = await this.apply({ type: "invite", inviterToken, list, inviter });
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

  /** Each socket's client IP (from the upgrade request), for the new-player limit. */
  private ips = new Map<string, string>();

  /** Each socket's message count in its current window (SOCKET_LIMIT). In memory: hibernation only follows quiet. */
  private rates = new Map<string, { start: number; n: number }>();

  onConnect(conn: Connection<ConnState>, ctx: ConnectionContext) {
    this.ips.set(conn.id, requestIp(ctx.request));
    const role = new URL(ctx.request.url).searchParams.get("role");
    if (!this.state.created) {
      this.sendTo(conn, { type: "error", code: "ROOM_NOT_FOUND", message: "That room doesn't exist." });
      conn.close(4004, "room not found");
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
    let rate = this.rates.get(conn.id);
    if (!rate || now - rate.start >= SOCKET_WINDOW_MS) this.rates.set(conn.id, (rate = { start: now, n: 0 }));
    // Over the limit: one error, then the rest of the window is dropped.
    if (++rate.n > SOCKET_LIMIT) {
      if (rate.n === SOCKET_LIMIT + 1) this.sendTo(conn, { type: "error", code: "RATE_LIMITED", message: "Slow down." });
      return;
    }
    const msg = parseClientMessage(raw);
    if (!msg) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Invalid message." });

    if (msg.type === "ping") return this.sendTo(conn, { type: "pong", t: msg.t, serverNow: now });

    if (msg.type === "join") {
      // The seat's account comes only from our own lookup of the token, never from the message.
      // A new visitor's join creates their player, named as they joined.
      const account = await this.accountFor(conn, msg.token, msg.name, msg.avatar);
      const seatOf = (token: string) => this.state.order.find((id) => this.state.players[id]!.token === token);
      const existing = seatOf(msg.token);
      const current = conn.state?.role === "player" ? conn.state.playerId : null;
      // A socket is one seat: it can re-join as itself, but never switch identities (no phantom players).
      if (current && current !== existing)
        return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: "Already joined as another player." });
      const avatar = (AVATARS as readonly string[]).includes(msg.avatar) ? msg.avatar : AVATARS[0];
      const seated = new Set(this.state.order);
      const err = await this.apply(
        { type: "join", playerId: existing ?? crypto.randomUUID().slice(0, 12), token: msg.token, name: msg.name, avatar, account },
        conn,
      );
      if (err) return;
      // The reducer may seat an account on its existing seat (another device), not the id we offered.
      const playerId = seatOf(msg.token);
      if (!playerId) return;
      // One live socket per player: close any older tab or device for the same seat.
      for (const other of this.getConnections<ConnState>()) {
        if (other.id !== conn.id && other.state?.role === "player" && other.state.playerId === playerId) {
          other.setState({ role: "pending" });
          other.close(4001, "opened in another tab");
        }
      }
      conn.setState({ role: "player", playerId });
      // Analytics: room_joined for a new seat only (not reconnects); player_active once a day.
      const joined = seated.has(playerId) ? [] : [{ event: "room_joined", properties: { mode: this.state.settings.mode } }];
      this.ctx.waitUntil(track(this.env, account?.accountId, joined));
      return this.broadcastViews();
    }

    const st = conn.state;
    if (!st || st.role !== "player") return this.sendTo(conn, { type: "error", code: "UNKNOWN_PLAYER", message: "Join the room first." });
    const playerId = st.playerId;

    switch (msg.type) {
      case "settings": {
        let packNames: Record<string, string> | undefined;
        let pool: Item[] | undefined;
        if (msg.packs) {
          const resolved = await this.resolvePacks(msg.packs);
          if (!resolved) return this.sendTo(conn, { type: "error", code: "UNKNOWN_PACK", message: "One of those packs doesn't exist." });
          packNames = resolved.names;
          // Mid-game pack changes need fresh puzzles, minus ones already played this game.
          if (this.state.phase !== "lobby") {
            const played = new Set([...(this.state.round ? [this.state.round.item.id] : [])]);
            pool = pickItems(resolved.items.filter((i) => !played.has(i.id)), POOL_SIZE);
          }
        }
        return void (await this.apply({ ...msg, playerId, packNames, pool }, conn));
      }
      case "start": {
        if (this.state.hostId !== playerId) return this.sendTo(conn, { type: "error", code: "NOT_HOST", message: "Only the host can start." });
        const resolved = await this.resolvePacks(this.state.settings.packs);
        // A race gets all of the packs' puzzles: it freezes their ids as its pool (core racePool). Classic, a sample.
        const race = this.state.settings.mode === "race";
        const items = race ? (resolved?.items ?? []) : pickItems(resolved?.items ?? [], POOL_SIZE);
        const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
        const err = await this.apply({ type: "start", playerId, items, seed, packNames: resolved?.names }, conn);
        if (!err) {
          this.gameStartedAt = now;
          await this.persist();
        }
        return;
      }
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

  async onClose(conn: Connection<ConnState>) {
    this.ips.delete(conn.id);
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

  // ---------- internals ----------

  /** Run an action through the reducer; persist, reschedule and broadcast if anything changed. Returns the reducer's error, if any. */
  private async apply(action: Action, from?: Connection<ConnState>): Promise<ReduceError | null> {
    // A race looks up each next puzzle of its frozen pool in the current content (an edited hint shows; a deleted
    // puzzle is skipped). Nothing else needs content here: Classic's puzzles are in the state.
    const content = this.state.race ? await getContent(this.env.DB, { waitUntil: (p) => this.ctx.waitUntil(p) }) : null;
    const before = this.state;
    // TEST_TIME_SCALE (tests only, never in wrangler.jsonc) divides every room timer; unset in production.
    const result: ReduceResult = reduce(before, action, Date.now(), {
      timeScale: Number(this.env.TEST_TIME_SCALE) || 1,
      puzzle: (id) => content?.byId.get(id),
    });
    if (result.error) {
      if (from) this.sendTo(from, { type: "error", code: result.error.code, message: result.error.message });
      return result.error;
    }
    for (const event of result.events) this.dispatchEvent(event);
    if (result.state === before) return null;

    this.state = result.state;
    if (before.phase !== "final" && this.state.phase === "final") this.onGameOver();
    await this.persist();
    await this.schedule();
    this.broadcastViews();
    return null;
  }

  /**
   * The player behind a device token (created for a new visitor): friend code and private account id.
   * Null for a malformed token or if D1 can't answer. Lowercased like readToken.
   */
  private async accountFor(conn: Connection<ConnState>, raw: string, name: string, avatar: string): Promise<SeatAccount | null> {
    const token = raw.toLowerCase();
    if (!validToken(token)) return null;
    try {
      // New players are limited per IP, as in the Worker: over the limit, the seat is a guest without a player.
      const p = await ensurePlayer(this.env.DB, token, newAccountGate(this.env, this.ips.get(conn.id) ?? "local"), { name, avatar });
      return p ? { accountId: p.account_id, friendId: p.friend_code } : null;
    } catch (e) {
      console.error("accountFor failed", e);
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
          c.close(4003, "removed by host");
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
    await this.ctx.storage.put(STORAGE_KEY, { room: this.state, gameStartedAt: this.gameStartedAt });
  }

  private async schedule() {
    const at = this.state.deadline ?? Date.now() + idleTtlMs(this.state.phase);
    await this.ctx.storage.setAlarm(at);
  }

  private onGameOver() {
    const s = this.state;
    const race = s.settings.mode === "race";
    const row = {
      code: s.code,
      players: s.order.length,
      rounds: race ? 0 : s.plan.length,
      plan: race ? "race" : s.plan.join(","),
      packs: s.settings.packs.join(","),
      durationMs: this.gameStartedAt ? Date.now() - this.gameStartedAt : 0,
    };
    // Writes paused (maintenance.ts): the game just isn't recorded.
    if (!writesPaused(this.env)) this.ctx.waitUntil(recordGame(this.env.DB, row).catch((e) => console.error("recordGame failed", e)));
  }

  /** Validate pack ids and collect their playable puzzles (null: a pack doesn't exist). */
  private async resolvePacks(ids: string[]): Promise<{ names: Record<string, string>; items: Item[] } | null> {
    const content = await getContent(this.env.DB, { waitUntil: (p) => this.ctx.waitUntil(p) });
    const items = packItems(content, ids);
    return items && { names: Object.fromEntries(ids.map((id) => [id, packName(content, id)])), items };
  }
}
