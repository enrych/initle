import {
  CONFIG,
  currentLevels,
  DEFAULT_ROUNDS_SETTINGS,
  ENTRY_NOT_CHECKED,
  type EntryResult,
  ErrorCode,
  idleTtlMs,
  initialRoundsRoom,
  parseClientMessage,
  phaseClock,
  reduceRounds,
  ReportRefusalCode,
  RoomCloseCode,
  ROUNDS_NOT_SET_UP,
  SocketRole,
  toRoundsView,
  type ClientMessage,
  type FindOutcome,
  type InviteTarget,
  type OpenRound,
  type RoomInvite,
  type RoomStatus,
  type RoundsAction,
  type KickedEvent,
  type RoundsResult,
  type RoundsRoom,
  type SeatAccount,
  type ServerMessage,
  type StuckHint,
} from "@initle/core";
import { database } from "@initle/db/d1";
import { Server, type Connection, type ConnectionContext } from "partyserver";
import { countFindLater } from "../names/alias-finds";
import { TOO_LATE, answerEntry } from "../names/entry-answer";
import type { NamedAnswer } from "../names/entry-check";
import { type EntryPlace, roomRound } from "../names/entry-receipt";
import { NOT_DRAWN_MESSAGES, type InitialsDraw, drawInitials } from "../names/initials-draw";
import { loadStuckHint } from "../names/stuck-hint";
import { warmTypoCandidates } from "../names/typo-candidates";
import { recordReport } from "../names/review-queue";
import { logFailure } from "../platform/log";
import { BACK_SOON, writesPaused } from "../platform/maintenance";
import { TOO_FAST } from "../platform/rate-limits";
import { timeScale } from "../platform/time-scale";
import type { Player } from "../players/player";
import { readPlayerToken } from "../players/player-token";
import { findPlayerByToken } from "../players/player-repo";
import { InFlightWork } from "./in-flight";
import { inviteInbox } from "./invite-inbox";
import { MessageWindows } from "./message-windows";
import { EntryBudgets, checkEntryInTime, readEntryReceipt, roomSigningSecret } from "./round-entries";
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
const SOCKET_LIMIT = 30;
export const SOCKET_WINDOW_MS = 10_000;
/** Length of a seat id offered to the reducer. */
const SEAT_ID_LENGTH = 12;

const WRITES_PAUSED: Refusal = { code: ErrorCode.TRY_AGAIN, message: BACK_SOON };
const ROOMS_UNAVAILABLE = "Rooms are unavailable right now. Try again soon.";
const REPORTS_IN_REVEAL = "Entries are reported from the round's reveal.";
const REPORT_NOT_VALID = "That entry can't be reported here.";
const REPORT_NOT_QUEUED = "Couldn't send that report. Try again.";

type JoinMessage = Extract<ClientMessage, { type: "join" }>;
type EntryMessage = Extract<ClientMessage, { type: "entry" }>;
type ReportMessage = Extract<ClientMessage, { type: "report" }>;
/** An entry as the room received it: from which seat, and when. */
type ReceivedEntry = EntryMessage & { playerId: string; receivedAt: number };
/** Why the room turned a message away, as the sender is told. */
type Refusal = { code: ErrorCode; message: string };
type ReportRefusal = { code: ReportRefusalCode; message: string };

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
    this.state = saved ? withStuckHints(withAllSettings(saved.room)) : initialRoundsRoom(this.name);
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
    return { exists: true, phase: this.state.phase, full: this.state.order.length >= CONFIG.MAX_PLAYERS };
  }

  /** Each socket's messages (SOCKET_LIMIT). */
  private socketMessages = new MessageWindows(SOCKET_WINDOW_MS);
  private entryBudgets = new EntryBudgets();
  /** Entries being checked: a round's end waits for them. */
  private entryChecks = new InFlightWork();

  private admit(conn: Connection<ConnState>, ctx: ConnectionContext) {
    if (!this.state.created) {
      this.sendTo(conn, { type: "error", code: ErrorCode.ROOM_NOT_FOUND, message: "That room doesn't exist." });
      conn.close(RoomCloseCode.NOT_FOUND, "room not found");
      return;
    }
    if (socketRole(ctx.request) === SocketRole.STAGE) {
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
    if (!msg) return this.sendTo(conn, { type: "error", code: ErrorCode.BAD_MESSAGE, message: "Invalid message." });
    if (msg.type === "ping") return this.sendTo(conn, { type: "pong", t: msg.t, serverNow: now });
    if (msg.type === "join") return this.join(conn, msg);

    const st = conn.state;
    if (!st || st.role !== "player") return this.sendTo(conn, { type: "error", code: ErrorCode.UNKNOWN_PLAYER, message: "Join the room first." });
    if (msg.type === "start") return this.startGame(conn, st.playerId);
    if (msg.type === "entry") return this.enter(conn, st.playerId, msg, now);
    if (msg.type === "report") return this.report(conn, st.playerId, msg, now);
    await this.apply({ ...msg, playerId: st.playerId }, conn);
  }

  /** Counts the message; over SOCKET_LIMIT in the window: one error, then the rest of the window is dropped. */
  private isOverSocketLimit(conn: Connection<ConnState>, now: number): boolean {
    const sent = this.socketMessages.count(conn.id, now);
    if (sent <= SOCKET_LIMIT) return false;
    if (sent === SOCKET_LIMIT + 1) this.sendTo(conn, { type: "error", code: ErrorCode.RATE_LIMITED, message: TOO_FAST });
    return true;
  }

  /**
   * The host starts a game on initials drawn for it: one per round, none twice, never a Daily's. Each round's stuck
   * hint is made with the draw, so the game runs on what the room keeps.
   */
  private async startGame(conn: Connection<ConnState>, playerId: string) {
    const paused = this.writesPausedRefusal();
    if (paused) return this.sendTo(conn, { type: "error", ...paused });
    if (roomSigningSecret(this.env) === null) return this.sendTo(conn, { type: "error", code: ErrorCode.TRY_AGAIN, message: ROOMS_UNAVAILABLE });
    const draw = await this.drawGameInitials();
    if (draw.result !== "drawn") return this.sendTo(conn, { type: "error", code: ErrorCode.TRY_AGAIN, message: NOT_DRAWN_MESSAGES[draw.result] });
    const stuckHintsByInitials = await this.loadStuckHints(draw.initials);
    if (stuckHintsByInitials === null) return this.sendTo(conn, { type: "error", code: ErrorCode.TRY_AGAIN, message: ROUNDS_NOT_SET_UP });
    await this.apply({ type: "start", playerId, initials: draw.initials, stuckHintsByInitials }, conn);
  }

  /** The round count's worth of playable initials at the room's levels; not ready when the draw failed. */
  private async drawGameInitials(): Promise<InitialsDraw> {
    try {
      const { roundCount, levels } = this.state.settings;
      return await drawInitials(this.env.DB, roundCount, levels, Date.now());
    } catch (e) {
      logFailure("Drawing a room's initials failed", e);
      return { result: "not-ready" };
    }
  }

  /** Each of the game's initials' stuck hint, for rounds of the room's length; null when they couldn't be read. */
  private async loadStuckHints(initials: readonly string[]): Promise<Record<string, StuckHint> | null> {
    try {
      const orm = database(this.env.DB);
      const clock = phaseClock(timeScale(this.env));
      const roundLengthMs = clock.length(this.state.settings.roundMs);
      const hints = await Promise.all(initials.map(async (text) => [text, await loadStuckHint(orm, text, roundLengthMs, clock)] as const));
      return Object.fromEntries(hints);
    } catch (e) {
      logFailure("Loading a room's stuck hints failed", e);
      return null;
    }
  }

  /**
   * A player's entry, `receivedAt` as it arrived: refused once the round's deadline has passed, else checked against
   * the names index and recorded. The check is tracked, so the round's end waits for it.
   */
  private async enter(conn: Connection<ConnState>, playerId: string, entry: EntryMessage, receivedAt: number) {
    const refusal = this.writesPausedRefusal() ?? this.entryBudgetRefusal(playerId, receivedAt);
    if (refusal) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, ...refusal });
    const secret = roomSigningSecret(this.env);
    if (secret === null) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, code: ErrorCode.TRY_AGAIN, message: ROOMS_UNAVAILABLE });
    const place = this.placeTakingEntriesAt(receivedAt);
    if (place === null) return this.replyToEntry(conn, entry.entryId, TOO_LATE);
    await this.entryChecks.track(this.checkAndRecord(conn, { ...entry, playerId, receivedAt }, place, secret));
  }

  /** In maintenance a game or an entry would write to the review queue: refused, as Solo's are. */
  private writesPausedRefusal(): Refusal | null {
    return writesPaused(this.env) ? WRITES_PAUSED : null;
  }

  /** Why an entry is over its player's or the room's budget (reports count too); null when it is within both. */
  private entryBudgetRefusal(playerId: string, now: number): Refusal | null {
    return this.entryBudgets.isOver(playerId, now) ? { code: ErrorCode.RATE_LIMITED, message: TOO_FAST } : null;
  }

  /**
   * Where the round taking entries at `receivedAt` is played; null when none is: between rounds, while paused, and
   * from the deadline on. An entry refused here is never checked, so a pause that lands after the deadline (before
   * the round's end) can't let a late one count.
   */
  private placeTakingEntriesAt(receivedAt: number): EntryPlace | null {
    const room = this.state;
    if (room.phase !== "round" || room.deadline === null || receivedAt >= room.deadline) return null;
    return this.placeOfRound(room.round);
  }

  /** Where entries in this room's round are made: what their receipts are bound to. */
  private placeOfRound(round: Pick<OpenRound, "index" | "initials">): EntryPlace {
    return { game: roomRound(this.state.code, round.index), initials: round.initials };
  }

  /**
   * Answered as in every mode (answerEntry). An entity named is recorded by the engine, which says what became of it. A
   * correction or an entry that didn't count goes only to the typist and the room keeps nothing of it: saving it would
   * show everyone that someone missed.
   */
  private async checkAndRecord(conn: Connection<ConnState>, entry: ReceivedEntry, place: EntryPlace, secret: string) {
    const check = await checkEntryInTime(this.env.DB, { initials: place.initials, text: entry.text }, this.ctx);
    if (!check) return this.sendTo(conn, { type: "entry-refused", entryId: entry.entryId, code: ErrorCode.TRY_AGAIN, message: ENTRY_NOT_CHECKED });
    const result = await answerEntry(secret, { ...place, text: entry.text }, check, (named) => this.recordFind(entry, named));
    this.replyToEntry(conn, entry.entryId, result);
  }

  /** The engine's record of an entity named by `entry`: what became of it. A find that counts is counted by its alias. */
  private async recordFind({ playerId, receivedAt }: ReceivedEntry, { aliasId, ...found }: NamedAnswer): Promise<FindOutcome> {
    const { events } = await this.apply({ type: "find", playerId, receivedAt, ...found });
    const outcome = events.find((event) => event.type === "find-result")!.outcome;
    if (outcome === "counted") countFindLater(this.env.DB, aliasId, this.ctx);
    return outcome;
  }

  private replyToEntry(conn: Connection<ConnState>, entryId: number, result: EntryResult) {
    this.sendTo(conn, { type: "entry-result", entryId, result });
  }

  /** A report from the reveal: the reporter alone is told whether it went to the review queue. */
  private async report(conn: Connection<ConnState>, playerId: string, report: ReportMessage, now: number) {
    const refusal = await this.queueReport(playerId, report.receipt, now);
    if (refusal) return this.sendTo(conn, { type: "report-refused", requestId: report.requestId, ...refusal });
    this.sendTo(conn, { type: "report-accepted", requestId: report.requestId });
  }

  /** Queues the report on the entry `receipt` names, signed in the revealed round; why not, when it isn't queued. */
  private async queueReport(playerId: string, receipt: string, now: number): Promise<ReportRefusal | null> {
    if (writesPaused(this.env)) return { code: ReportRefusalCode.MAINTENANCE, message: BACK_SOON };
    if (this.entryBudgets.isOver(playerId, now)) return { code: ReportRefusalCode.RATE_LIMITED, message: TOO_FAST };
    const secret = roomSigningSecret(this.env);
    if (secret === null) return { code: ReportRefusalCode.TRY_AGAIN, message: ROOMS_UNAVAILABLE };
    if (this.state.phase !== "reveal") return { code: ReportRefusalCode.OUT_OF_WINDOW, message: REPORTS_IN_REVEAL };
    const entry = await readEntryReceipt(secret, receipt, this.placeOfRound(this.state.round));
    if (!entry) return { code: ReportRefusalCode.INVALID_RECEIPT, message: REPORT_NOT_VALID };
    try {
      await recordReport(this.env.DB, entry);
      return null;
    } catch (e) {
      logFailure("Queueing a room report failed", e);
      return { code: ReportRefusalCode.TRY_AGAIN, message: REPORT_NOT_QUEUED };
    }
  }

  /** Seat this socket (a new seat, or the token's own again) and close any older socket of the same seat. */
  private async join(conn: Connection<ConnState>, msg: JoinMessage) {
    // The seat's account and photo come only from our own lookup of the token, never from the message.
    const player = await this.findPlayerOfToken(msg.token);
    const account = player && { accountId: player.account_id, friendId: player.friend_code };
    const photoUrl = player?.photo_url ?? null;
    const token = await seatToken(msg.token);
    const existing = this.seatOf(token);
    const current = conn.state?.role === "player" ? conn.state.playerId : null;
    // A socket is one seat: it can re-join as itself, but never switch identities (no phantom players).
    if (current && current !== existing) return this.sendTo(conn, { type: "error", code: ErrorCode.BAD_MESSAGE, message: "Already joined as another player." });
    const offeredId = existing ?? crypto.randomUUID().slice(0, SEAT_ID_LENGTH);
    const { error } = await this.apply({ type: "join", playerId: offeredId, token, name: msg.name, photoUrl, account }, conn);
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
   * Entries are refused from the deadline on (placeTakingEntriesAt), so once the checks under way are done, no
   * find can be on its way: the round is scored with the misses. The engine refuses the end if the round was paused
   * or ended meanwhile; a paused round ends here again once resumed.
   */
  private async endRound() {
    await this.entryChecks.drain();
    if (this.state.phase !== "round") return;
    const misses = await findRoundMisses(this.env.DB, this.placeOfRound(this.state.round), this.state.round);
    await this.apply({ type: "round-end", misses });
  }

  private hasConnections(): boolean {
    return [...this.getConnections()].length > 0;
  }

  /** Nobody is here and nothing is timed: the room is forgotten, so its code can be used again. */
  private async forgetRoom() {
    const invites = this.state.invites;
    // Forgotten before the inboxes are told: a socket arriving while they are finds no room, not one being wiped.
    await this.ctx.storage.deleteAll();
    this.state = initialRoundsRoom(this.name);
    await this.endOpenInvites(invites);
  }

  /**
   * An invite lives as long as its room: each open one leaves its invitee's inbox. One that can't be told is dropped
   * by the inbox's own backstop.
   */
  private async endOpenInvites(invites: RoomInvite[]) {
    const open = invites.filter((invite) => invite.status === "open");
    await Promise.all(
      open.map((invite) =>
        inviteInbox(this.env, invite.accountId)
          .takeInvite(invite.id)
          .catch((e) => logFailure("Ending a room's invite failed", e)),
      ),
    );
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
      this.warmRoundOpened(before);
    }
    return result;
  }

  /** A round that opened since `before` has its initials' spellings warmed, so its first miss finds them. */
  private warmRoundOpened(before: RoundsRoom) {
    const room = this.state;
    if (room.phase !== "round") return;
    if (before.phase === "round" && before.round.index === room.round.index) return;
    warmTypoCandidates(this.env.DB, room.round.initials, this.ctx);
  }

  /**
   * The player behind a token. Rooms never create players: only the
   * HTTP path does (GET /api/me, which the client awaits before joining, with its per-IP new-player limit and
   * maintenance gate). A token with no player yet (over that limit, in maintenance, or /api/me too slow) sits as a
   * guest, exactly as over the limit. Null then, for an unreadable token, without the secret to read it, or if D1
   * can't answer.
   */
  private async findPlayerOfToken(raw: string): Promise<Player | null> {
    const secret = this.env.PLAYER_TOKEN_SECRET;
    if (!secret) return null;
    try {
      return await findPlayerByToken(this.env.DB, await readPlayerToken(secret, raw));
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

/**
 * A saved room with every setting and no other, its levels under their current names: one saved before rooms picked
 * levels has none (it picked letters, or nothing before that), and plays the default levels. Saved rooms go when their
 * idle alarm clears the storage, so once the longest idle time has passed after the release that added levels (or
 * renamed one), every saved room has them under their current names.
 */
function withAllSettings(room: RoundsRoom): RoundsRoom {
  const { roundCount, roundMs, levels } = { ...DEFAULT_ROUNDS_SETTINGS, ...room.settings };
  return { ...room, settings: { roundCount, roundMs, levels: currentLevels(levels) } };
}

/**
 * A saved room whose game started before rounds had stuck hints has none: its rounds are played without one. Saved
 * rooms go when their idle alarm clears the storage, so once the longest idle time has passed after the release that
 * added hints, every saved game has them.
 */
function withStuckHints(room: RoundsRoom): RoundsRoom {
  if (room.phase !== "round" && room.phase !== "reveal") return room;
  return { ...room, stuckHintsByInitials: room.stuckHintsByInitials ?? {} };
}
