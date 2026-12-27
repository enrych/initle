import {
  CONFIG,
  EntryReportKind,
  type EntryResult,
  type ErrorCode,
  emojiAvatar,
  idleTtlMs,
  initialRoundsRoom,
  parseClientMessage,
  reduceRounds,
  RoomCloseCode,
  toRoundsView,
  type ClientMessage,
  type InviteTarget,
  type RoomStatus,
  type RoundsAction,
  type KickedEvent,
  type RoundsResult,
  type RoundsRoom,
  type SeatAccount,
  type ServerMessage,
} from "@initle/core";
import { Server, type Connection, type ConnectionContext } from "partyserver";
import { checkEntry } from "../names/entry-check";
import { type EntryReceipt, readReceipt, signReceipt } from "../names/entry-receipt";
import { drawInitials } from "../names/initials-draw";
import { recordReport } from "../names/review-queue";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { withTimeout } from "../platform/timeout";
import { avatarOf } from "../players/avatar";
import { type Player, isDeviceToken } from "../players/player";
import { findPlayer } from "../players/player-repo";
import { TOO_LATE, findReplyOf } from "./entry-replies";
import { InFlightWork } from "./in-flight";
import { MessageWindows } from "./message-windows";
import { findRoundMisses } from "./round-misses";
import { seatToken } from "./seat-tokens";
import { socketRole } from "./socket-role";

/**
 * A socket's part in the room. `waiting`: a player turned away while a game is on, shown the room as the stage screen
 * sees it until the lobby, when the client joins again.
 */
type ConnState = { role: "player"; playerId: string } | { role: "stage" } | { role: "waiting" } | { role: "pending" };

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
/**
 * Entries and reports per player per window: one a second, 2-3x the fastest a person types names. Counted by seat, so
 * a reconnect doesn't reset it.
 */
export const PLAYER_ENTRY_LIMIT = 60;
/** Entries per room per window: a full room typing a name every two seconds each. Bounds what one room asks of D1. */
export const ROOM_ENTRY_LIMIT = 300;
export const ENTRY_WINDOW_MS = 60_000;
/** How long an entry's check may take before its typist is told to send it again. A round's end waits this long at most. */
export const ENTRY_CHECK_TIMEOUT_MS = 3_000;
/** The one key the room's own entry count is kept under. */
const WHOLE_ROOM = "room";

const NO_INITIALS = "Initle has no initials to play yet. Try again in a little while.";
/** The feature the signing secret's check names when the Worker has none. */
const SIGNED_FEATURE = "Rooms";
const ROOMS_UNAVAILABLE = "Rooms are unavailable right now. Try again soon.";
const CHECK_FAILED = "Couldn't check that. Try again.";
const REPORTS_IN_REVEAL = "Entries are reported from the round's reveal.";
const REPORT_NOT_VALID = "That entry can't be reported here.";
const TOO_FAST = "Slow down.";

type JoinMessage = Extract<ClientMessage, { type: "join" }>;
type EntryMessage = Extract<ClientMessage, { type: "entry" }>;
type ReportMessage = Extract<ClientMessage, { type: "report" }>;
/** Signs an entry's receipt, for the report it may take from the reveal. */
type SignEntryReceipt = (receipt: EntryReceipt) => Promise<string>;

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
    const { error } = await this.apply({ type: "invite", inviterToken: await seatToken(inviterToken), list, inviter });
    if (error) return { added: [], error: error.message };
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

  /** Each socket's messages (SOCKET_LIMIT). */
  private socketMessages = new MessageWindows(SOCKET_WINDOW_MS);
  /** Each seat's entries and reports (PLAYER_ENTRY_LIMIT), and the whole room's entries (ROOM_ENTRY_LIMIT). */
  private playerEntries = new MessageWindows(ENTRY_WINDOW_MS);
  private roomEntries = new MessageWindows(ENTRY_WINDOW_MS);
  /** Entries being checked: a round's end waits for them. */
  private entryChecks = new InFlightWork();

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
    if (msg.type === "start") return this.startGame(conn, st.playerId);
    if (msg.type === "entry") return this.enter(conn, st.playerId, msg, now);
    if (msg.type === "report") return this.report(conn, st.playerId, msg, now);
    await this.apply({ ...msg, playerId: st.playerId }, conn);
  }

  /** Counts the message; over SOCKET_LIMIT in the window: one error, then the rest of the window is dropped. */
  private isOverSocketLimit(conn: Connection<ConnState>, now: number): boolean {
    const sent = this.socketMessages.count(conn.id, now);
    if (sent <= SOCKET_LIMIT) return false;
    if (sent === SOCKET_LIMIT + 1) this.sendTo(conn, { type: "error", code: "RATE_LIMITED", message: TOO_FAST });
    return true;
  }

  /** The host starts a game on initials drawn for it: one per round, none twice, never a Daily's. */
  private async startGame(conn: Connection<ConnState>, playerId: string) {
    if (this.signingSecret() === null) return this.sendTo(conn, { type: "error", code: "TRY_AGAIN", message: ROOMS_UNAVAILABLE });
    const initials = await this.drawGameInitials();
    if (!initials) return this.sendTo(conn, { type: "error", code: "TRY_AGAIN", message: NO_INITIALS });
    await this.apply({ type: "start", playerId, initials }, conn);
  }

  /** The round count's worth of playable initials; null when there aren't enough yet, or the draw failed. */
  private async drawGameInitials(): Promise<string[] | null> {
    try {
      const draw = await drawInitials(this.env.DB, this.state.settings.roundCount, Date.now());
      return draw.result === "drawn" ? draw.initials : null;
    } catch (e) {
      logFailure("Drawing a room's initials failed", e);
      return null;
    }
  }

  /**
   * A player's entry, `receivedAt` as it arrived: refused once the round's deadline has passed, else checked against
   * the names index and recorded. The check is tracked, so the round's end waits for it.
   */
  private async enter(conn: Connection<ConnState>, playerId: string, entry: EntryMessage, receivedAt: number) {
    const refusal = this.entryBudgetRefusal(playerId, receivedAt);
    if (refusal) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, ...refusal });
    const secret = this.signingSecret();
    if (secret === null) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, code: "TRY_AGAIN", message: ROOMS_UNAVAILABLE });
    const initials = this.initialsTakingEntriesAt(receivedAt);
    if (initials === null) return this.replyToEntry(conn, entry.entryId, TOO_LATE);
    const signEntryReceipt = (receipt: EntryReceipt) => signReceipt(secret, receipt);
    await this.entryChecks.track(this.checkAndRecord(conn, playerId, entry, initials, receivedAt, signEntryReceipt));
  }

  /**
   * The secret that signs entries' receipts; null when the Worker has none (the check logs it): a room then takes no
   * game and no entry, failing closed as Solo does.
   */
  private signingSecret(): string | null {
    try {
      return requireSigningSecret(this.env, SIGNED_FEATURE);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return null;
    }
  }

  /** Why an entry or report is over its player's or the room's budget; null when it is within both. */
  private entryBudgetRefusal(playerId: string, now: number): { code: ErrorCode; message: string } | null {
    const isOver = this.playerEntries.count(playerId, now) > PLAYER_ENTRY_LIMIT || this.roomEntries.count(WHOLE_ROOM, now) > ROOM_ENTRY_LIMIT;
    return isOver ? { code: "RATE_LIMITED", message: TOO_FAST } : null;
  }

  /**
   * The initials of the round taking entries at `receivedAt`; null when none is: between rounds, while paused, and
   * from the deadline on. An entry refused here is never checked, so a pause that lands after the deadline (before
   * the round's end) can't let a late one count.
   */
  private initialsTakingEntriesAt(receivedAt: number): string | null {
    const room = this.state;
    if (room.phase !== "round" || room.deadline === null || receivedAt >= room.deadline) return null;
    return room.round.initials;
  }

  /** The check's answer is recorded by the engine, which says what became of a find; a correction goes only to the typist. */
  private async checkAndRecord(conn: Connection<ConnState>, playerId: string, entry: EntryMessage, initials: string, receivedAt: number, signEntryReceipt: SignEntryReceipt) {
    const check = await this.checkInTime(initials, entry.text, receivedAt);
    if (!check) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, code: "TRY_AGAIN", message: CHECK_FAILED });
    if (check.result === "corrected") return this.replyToEntry(conn, entry.entryId, { result: "corrected", name: check.name });
    if (check.result === "not_counted") {
      await this.apply({ type: "not-counted", playerId, text: entry.text, receivedAt });
      const receipt = await signEntryReceipt({ initials, text: entry.text, kind: EntryReportKind.SHOULD_COUNT });
      return this.replyToEntry(conn, entry.entryId, { result: "not_counted", receipt });
    }
    const found = { nameId: check.nameId, name: check.name };
    const { events } = await this.apply({ type: "find", playerId, receivedAt, ...found });
    const outcome = events.find((event) => event.type === "find-result")!.outcome;
    const signCounted = () => signEntryReceipt({ initials, text: found.name, kind: EntryReportKind.SHOULD_NOT_COUNT });
    this.replyToEntry(conn, entry.entryId, await findReplyOf(outcome, found, signCounted));
  }

  /** The names index's check of an entry, or null when it failed or took too long. */
  private async checkInTime(initials: string, text: string, receivedAt: number) {
    try {
      return await withTimeout(checkEntry(this.env.DB, { initials, text }, receivedAt), ENTRY_CHECK_TIMEOUT_MS, "An entry's check");
    } catch (e) {
      logFailure("Checking a room entry failed", e);
      return null;
    }
  }

  private replyToEntry(conn: Connection<ConnState>, entryId: number, result: EntryResult) {
    this.sendTo(conn, { type: "entry-result", entryId, result });
  }

  /** A report from the reveal goes to the review queue: the entry its receipt names, signed under the revealed round's initials. */
  private async report(conn: Connection<ConnState>, playerId: string, report: ReportMessage, now: number) {
    const refusal = this.entryBudgetRefusal(playerId, now);
    if (refusal) return this.sendTo(conn, { type: "error", ...refusal });
    const secret = this.signingSecret();
    if (secret === null) return this.sendTo(conn, { type: "error", code: "TRY_AGAIN", message: ROOMS_UNAVAILABLE });
    if (this.state.phase !== "reveal") return this.sendTo(conn, { type: "error", code: "BAD_PHASE", message: REPORTS_IN_REVEAL });
    const receipt = await readEntryReceipt(secret, report.receipt, this.state.round.initials);
    if (!receipt) return this.sendTo(conn, { type: "error", code: "BAD_MESSAGE", message: REPORT_NOT_VALID });
    try {
      await recordReport(this.env.DB, receipt.kind, { initials: receipt.initials, text: receipt.text }, now);
    } catch (e) {
      logFailure("Queueing a room report failed", e);
    }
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
    const { error } = await this.apply({ type: "join", playerId: offeredId, token, name: msg.name, avatar, account }, conn);
    if (error?.code === "GAME_IN_PROGRESS") return this.waitForNextGame(conn);
    if (error) return;
    // The reducer may seat an account on its existing seat (another device), not the id we offered.
    const playerId = this.seatOf(token);
    if (!playerId) return;
    this.closeOtherSockets(conn, playerId);
    conn.setState({ role: "player", playerId });
    this.broadcastViews();
  }

  /** A newcomer during a game watches it as the stage screen does; their client joins again once the room is in the lobby. */
  private waitForNextGame(conn: Connection<ConnState>) {
    conn.setState({ role: "waiting" });
    this.sendTo(conn, { type: "view", view: toRoundsView(this.state, null, Date.now()) });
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
    this.socketMessages.forget(conn.id);
    const st = conn.state;
    if (!st || st.role !== "player") return;
    const stillHere = [...this.getConnections<ConnState>()].some(
      (c) => c.id !== conn.id && c.state?.role === "player" && c.state.playerId === st.playerId,
    );
    if (!stillHere) await this.apply({ type: "leave", playerId: st.playerId });
  }

  /**
   * The only clock: a round, its reveal and an idle room each end here. A timed phase's alarm is set at its deadline;
   * an early one (a clock skew) is set again, and an untimed room's (lobby, final, paused) clears the room once
   * nobody is connected.
   */
  private async runTimers() {
    const now = Date.now();
    const isDue = this.state.deadline !== null && now >= this.state.deadline;
    if (isDue) await this.endTimedPhase();
    else if (this.state.deadline === null && !this.hasConnections()) return this.forgetRoom();
    await this.schedule();
  }

  /** A round ends with `round-end`; a reveal moves on with `tick`. */
  private async endTimedPhase() {
    if (this.state.phase === "round") await this.endRound();
    else await this.apply({ type: "tick" });
  }

  /**
   * Entries are refused from the deadline on (initialsTakingEntriesAt), so once the checks under way are done, no
   * find can be on its way: the round is scored with the misses. The engine refuses the end if the round was paused
   * or ended meanwhile; a paused round ends here again once resumed.
   */
  private async endRound() {
    await this.entryChecks.drain();
    if (this.state.phase !== "round") return;
    const misses = await findRoundMisses(this.env.DB, this.state.round);
    await this.apply({ type: "round-end", misses });
  }

  private hasConnections(): boolean {
    return [...this.getConnections()].length > 0;
  }

  /** Nobody is here and nothing is timed: the room is forgotten, so its code can be used again. */
  private async forgetRoom() {
    await this.ctx.storage.deleteAll();
    this.state = initialRoundsRoom(this.name);
  }

  /**
   * Run an action through the reducer; persist, reschedule and broadcast if anything changed. A kick is told to the
   * room here; a find's result is for the entry's caller to reply with.
   */
  private async apply(action: RoundsAction, from?: Connection<ConnState>): Promise<RoundsResult> {
    const before = this.state;
    const result = reduceRounds(before, action, Date.now(), { timeScale: timeScale(this.env) });
    if (result.error && from) this.sendTo(from, { type: "error", code: result.error.code, message: result.error.message });
    for (const event of result.events) if (event.type === "kicked") this.tellKicked(event);
    if (result.state !== before) {
      this.state = result.state;
      await this.persist();
      await this.schedule();
      this.broadcastViews();
    }
    return result;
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

  /** A kick is told to everyone, and closes the kicked player's sockets. */
  private tellKicked(event: KickedEvent) {
    const msg = JSON.stringify({ type: "event", event } satisfies ServerMessage);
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

/** The entry a receipt was signed for under `initials`; null when it is forged, altered or from other initials. */
async function readEntryReceipt(secret: string, receipt: string, initials: string): Promise<EntryReceipt | null> {
  try {
    return await readReceipt(secret, receipt, initials);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return null;
  }
}
