// A game in the Room Durable Object (#193): the host's start draws the initials, entries are checked against the names
// index and recorded by the engine, and the alarm at a round's deadline is the only thing that ends it.
import { type ClientMessage, DIFFICULTY_LEVELS, NO_INITIALS_YET, TOO_FEW_AT_LEVELS, type RoundsRoom, type ServerMessage, ROUND_REVEAL_MS, ReportRefusalCode, dayDate, earliestDayInUse, idleTtlMs, signJson } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BACK_SOON } from "../src/platform/maintenance";
import { TOO_FAST } from "../src/platform/rate-limits";
import { ENTRY_CHECK_TIMEOUT_MS, ENTRY_WINDOW_MS, PLAYER_ENTRY_LIMIT, ROOM_ENTRY_LIMIT } from "../src/rooms/round-entries";
import { forgetTypoCandidates } from "../src/names/typo-candidates";
import { MISSES_TIMEOUT_MS } from "../src/rooms/round-misses";
import { addEntity, countingDb, db, newToken, playCountOf, setDaily, setSetting } from "./helpers";

const START = Date.parse("2026-12-28T10:00:00.000Z");
const ROUND_MS = 60_000;
/** Three entities each, most viewed first; the room's games draw from the first three, the fourth is today's Daily. */
const NAMES_BY_INITIALS: Record<string, string[]> = {
  BB: ["Breaking Bad", "Big Bang", "Bugs Bunny"],
  SM: ["Steve Martin", "Spider Man", "Sailor Moon"],
  KP: ["Katy Perry", "Kung Pao", "Kim Possible"],
  DV: ["Danny Vinci", "Dick Van", "Dita Von"],
};
const DAILY_INITIALS = "DV";
/** In alphabetical order. */
const GAME_INITIALS = ["BB", "KP", "SM"];
/** A near-certain misspelling of each initials' best-known label. */
const MISSPELT: Record<string, string> = { BB: "Breakng Bad", SM: "Steve Martn", KP: "Katy Pery" };
const SECRET = "test-room-secret";
/** A receipt, as an entry's reply carries it: opaque here. */
const RECEIPT = expect.any(String);

type Socket = ReturnType<typeof socket>;
type RoomInternals = {
  state: RoundsRoom;
  getConnections: () => Iterable<unknown>;
  env: Env;
  onMessage: (conn: unknown, raw: string) => Promise<void>;
  create: (code: string) => Promise<boolean>;
  onAlarm: () => Promise<void>;
  onClose: (conn: unknown) => Promise<void>;
  onStart: () => Promise<void>;
};

const entityIds: Record<string, number> = {};
/** Every entity here is of this class, so a find shows it carries its class through the room. */
const ENTITY_CLASS = "film";
const named = (label: string) => ({ entityId: entityIds[label], alias: label, entityClass: ENTITY_CLASS });
let rooms = 0;

/** A socket as the Room sees it: what it was sent, and its state (its seat once joined). */
function socket(id: string) {
  const sent: ServerMessage[] = [];
  const conn = {
    id,
    state: { role: "pending" } as { role: string; playerId?: string },
    send: (message: string) => void sent.push(JSON.parse(message)),
    close() {},
    setState(state: never) {
      conn.state = state;
    },
  };
  const ofType = <T extends ServerMessage["type"]>(type: T) => sent.filter((message): message is Extract<ServerMessage, { type: T }> => message.type === type);
  return { conn, sent, seatId: () => conn.state.playerId!, ofType, replies: () => ofType("entry-result").map((reply) => reply.result) };
}

const send = (room: RoomInternals, from: Socket, message: ClientMessage) => room.onMessage(from.conn, JSON.stringify(message));

/** The sockets open on the room under test: what it broadcasts to. */
let openSockets: Socket[] = [];

async function join(room: RoomInternals, id: string, token = newToken(), name = id) {
  const joined = socket(id);
  openSockets.push(joined);
  await send(room, joined, { type: "join", token, name });
  return joined;
}

let entryIds = 0;
const enter = (room: RoomInternals, from: Socket, text: string) => send(room, from, { type: "entry", entryId: ++entryIds, text });

let reportIds = 0;
/** Reports the entry `receipt` names from `from`'s reveal: the room's reply to it. */
async function report(room: RoomInternals, from: Socket, receipt: string) {
  const requestId = ++reportIds;
  await send(room, from, { type: "report", requestId, receipt });
  const replies = from.sent.filter((message) => (message.type === "report-accepted" || message.type === "report-refused") && message.requestId === requestId);
  expect(replies).toHaveLength(1);
  const { requestId: _, ...reply } = replies[0] as Extract<ServerMessage, { type: "report-accepted" | "report-refused" }>;
  return reply;
}
const ACCEPTED = { type: "report-accepted" };
const refused = (code: ReportRefusalCode) => expect.objectContaining({ type: "report-refused", code, message: expect.any(String) });

/** A D1 whose every call first waits for `before`: an index lookup as slow, or as broken, as a test needs. */
function delayedDb(real: D1Database, before: () => Promise<void>): D1Database {
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const delayed = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: (...args: [string?]) => before().then(() => statement.first(...(args as []))),
      all: () => before().then(() => statement.all()),
      run: () => before().then(() => statement.run()),
      raw: (...args: unknown[]) => before().then(() => (statement.raw as (...a: unknown[]) => Promise<unknown>)(...args)),
    } as unknown as D1PreparedStatement;
    realOf.set(delayed, statement);
    return delayed;
  };
  const delayedDatabase = {
    prepare: (query: string) => wrap(real.prepare(query)),
    batch: (statements: D1PreparedStatement[]) => before().then(() => real.batch(statements.map((statement) => realOf.get(statement) ?? statement))),
    withSession: () => delayedDatabase,
    getBookmark: () => null,
  } as unknown as D1Database;
  return delayedDatabase;
}

/** A gate a slow lookup waits at until the test opens it. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, wait: () => opened };
}

const roomStub = (code: string) => env.Room.get(env.Room.idFromName(code));

/** A new room with Ana (the host), Ben and Cy seated, set to 3 rounds of a minute. */
async function inRoom(test: (room: RoomInternals, seats: { ana: Socket; ben: Socket; cy: Socket }, storage: DurableObjectStorage) => Promise<void>) {
  const code = `G${"BCDFGHJKLMNPQRSTVWXZ"[rooms++ % 20]}${"BCDFGHJKLMNPQRSTVWXZ"[Math.floor(rooms / 20)]}Z`;
  await getServerByName(env.Room, code);
  await runInDurableObject(roomStub(code), async (instance, state) => {
    const room = instance as unknown as RoomInternals;
    keepAlarmInTest(state.storage);
    holdBackgroundWorkInTest(state);
    await room.create(code);
    room.env = { ...env, PROGRESS_SECRET: SECRET } as Env;
    openSockets = [];
    room.getConnections = () => openSockets.map((open) => open.conn);
    const ana = await join(room, "ana");
    const ben = await join(room, "ben");
    const cy = await join(room, "cy");
    await send(room, ana, { type: "settings", roundCount: 3, roundMs: ROUND_MS });
    await test(room, { ana, ben, cy }, state.storage);
  });
}

/**
 * Holds the room's alarm in the test instead of in workerd. workerd schedules alarms on the real clock: an alarm at a
 * fake-clock time the real clock has passed is read back as the real now and fires for real, mid-test.
 */
function keepAlarmInTest(storage: DurableObjectStorage) {
  let alarm: number | null = null;
  storage.setAlarm = async (scheduledTime) => void (alarm = new Date(scheduledTime).getTime());
  storage.getAlarm = async () => alarm;
}

/** What the room left running after it answered: a test waits for it with `settled`. */
const leftRunning: Promise<unknown>[] = [];
const settled = async () => void (await Promise.all(leftRunning.splice(0)));
function holdBackgroundWorkInTest(state: DurableObjectState) {
  state.waitUntil = (promise) => void leftRunning.push(promise);
}

async function startGame(room: RoomInternals, host: Socket) {
  await send(room, host, { type: "start" });
  expect(room.state.phase).toBe("round");
}

function deadlineOf(room: RoomInternals): number {
  if (room.state.deadline === null) throw new Error(`no deadline in ${room.state.phase}`);
  return room.state.deadline;
}

const roundInitials = (room: RoomInternals) => (room.state.phase === "round" || room.state.phase === "reveal" ? room.state.round.initials : null);
/** A label for the round being played, by its rank under its initials (0: the best known). */
const nameFor = (room: RoomInternals, rank: number) => NAMES_BY_INITIALS[roundInitials(room)!]![rank]!;

const reviews = async () => (await db.prepare("SELECT reason, initials, entry, entity_id, occurrences FROM entry_reviews ORDER BY reason, entry").all()).results;

beforeAll(async () => {
  for (const list of Object.values(NAMES_BY_INITIALS)) for (const [place, label] of list.entries()) entityIds[label] = await addEntity(label, (list.length - place) * 1000, [], { className: ENTITY_CLASS });
  await setSetting("well_known_min_views", 1);
  // Every initials here is easy: a room's default levels (easy and medium) deal them.
  await setSetting("level_easy_min_well_known", 3);
  await setSetting("typo_suggestions_enabled", true);
  await setDaily(dayDate(earliestDayInUse(START) + 1), DAILY_INITIALS);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(async () => {
  vi.useRealTimers();
  await db.prepare("DELETE FROM entry_reviews").run();
});

describe("starting a game", () => {
  it("draws one playable initials per round, none twice and never a Daily's, and starts the first round", async () => {
    await inRoom(async (room, { ana }) => {
      await startGame(room, ana);
      if (room.state.phase !== "round") throw new Error("not started");
      expect([...room.state.initials].sort()).toEqual(GAME_INITIALS);
      expect(room.state.deadline).toBe(START + ROUND_MS);
      expect(room.state.round.playerIds).toHaveLength(3);
    });
  });

  it("gives every round the stuck hint of its own initials, with the view each player is sent (#351)", async () => {
    await inRoom(async (room, { ana }) => {
      await startGame(room, ana);
      if (room.state.phase !== "round") throw new Error("not started");
      const hint = { entityClasses: [ENTITY_CLASS], shownWithMsLeft: ROUND_MS - 30_000 };
      expect(Object.keys(room.state.stuckHintsByInitials).sort()).toEqual(GAME_INITIALS);
      for (const initials of GAME_INITIALS) expect(room.state.stuckHintsByInitials[initials]).toEqual(hint);
      const view = ana.sent.findLast((message) => message.type === "view");
      expect(view).toMatchObject({ view: { round: { initials: room.state.round.initials, stuckHint: hint } } });
    });
  });

  it("is the host's alone", async () => {
    await inRoom(async (room, { ben }) => {
      await send(room, ben, { type: "start" });
      expect(ben.sent.at(-1)).toEqual({ type: "error", code: "NOT_HOST", message: "Only the host can start." });
      expect(room.state.phase).toBe("lobby");
    });
  });

  it("fails closed, starting nothing, when the Worker has no secret to sign entries' receipts with", async () => {
    await inRoom(async (room, { ana }) => {
      room.env = { ...env } as Env;
      await send(room, ana, { type: "start" });
      expect(ana.sent.at(-1)).toEqual({ type: "error", code: "TRY_AGAIN", message: "Rooms are unavailable right now. Try again soon." });
      expect(room.state.phase).toBe("lobby");
    });
  });

  it("says so, and starts nothing, while there aren't enough playable initials for the rounds", async () => {
    await inRoom(async (room, { ana }) => {
      await send(room, ana, { type: "settings", roundCount: 4, levels: [...DIFFICULTY_LEVELS] });
      await send(room, ana, { type: "start" });
      expect(ana.sent.at(-1)).toEqual({ type: "error", code: "TRY_AGAIN", message: NO_INITIALS_YET });
      expect(room.state.phase).toBe("lobby");
    });
  });
});

describe("the levels the host picks", () => {
  it("are those the rounds' initials are drawn from", async () => {
    await inRoom(async (room, { ana }) => {
      await send(room, ana, { type: "settings", levels: ["easy"] });
      expect(room.state.settings.levels).toEqual(["easy"]);
      await startGame(room, ana);
      if (room.state.phase !== "round") throw new Error("not started");
      expect([...room.state.initials].sort()).toEqual(GAME_INITIALS);
    });
  });

  it("start nothing, and say so, when they have too few initials for the rounds", async () => {
    await inRoom(async (room, { ana }) => {
      await send(room, ana, { type: "settings", levels: ["hard", "impossible"] });
      await send(room, ana, { type: "start" });
      expect(ana.sent.at(-1)).toEqual({ type: "error", code: "TRY_AGAIN", message: TOO_FEW_AT_LEVELS });
      expect(room.state.phase).toBe("lobby");
    });
  });

  it("change with the other settings in one message, or none of them do", async () => {
    await inRoom(async (room, { ana }) => {
      await send(room, ana, { type: "settings", roundCount: 4, levels: ["extreme"] as never });
      expect(ana.sent.at(-1)).toMatchObject({ type: "error", code: "BAD_MESSAGE" });
      expect(room.state.settings).toMatchObject({ roundCount: 3, levels: ["easy", "medium"] });
      await send(room, ana, { type: "settings", roundCount: 4, levels: ["impossible", "easy"] });
      expect(room.state.settings).toMatchObject({ roundCount: 4, levels: ["easy", "impossible"] });
    });
  });

  it("read a room saved with the hardest level under its former name, legendary, as impossible", async () => {
    await inRoom(async (room, _seats, storage) => {
      const saved = { ...room.state, settings: { ...room.state.settings, levels: ["hard", "legendary"] } };
      await storage.put("rounds-room", { room: saved });
      await room.onStart();
      expect(room.state.settings.levels).toEqual(["hard", "impossible"]);
    });
  });
});

describe("an entry", () => {
  it("that is a name counts once, and only its typist hears what became of it", async () => {
    await inRoom(async (room, { ana, ben, cy }) => {
      await startGame(room, ana);
      const name = nameFor(room, 0);
      await enter(room, ben, name.toLowerCase());
      await enter(room, ben, name);
      const found = named(name);
      expect(ben.replies()).toEqual([{ result: "accepted", receipt: RECEIPT, ...found }, { result: "already_found", ...found }]);
      expect(room.state.phase === "round" && room.state.round.finds).toEqual({ [ben.seatId()]: [found] });
      for (const other of [ana, cy]) expect(JSON.stringify(other.sent)).not.toContain(name);
    });
  });

  it("that is a name counts a find by its alias once per player in the round: each player who finds it counts", async () => {
    await inRoom(async (room, { ana, ben, cy }) => {
      await startGame(room, ana);
      const name = nameFor(room, 1);
      const plays = () => playCountOf(entityIds[name]!, name, roundInitials(room)!);
      const before = await plays();
      await enter(room, ben, name);
      await enter(room, ben, name.toLowerCase());
      await enter(room, cy, name);
      await settled();
      expect(await plays()).toBe(before + 2);
    });
  });

  it("that is misspelt is offered its correction, the round's start having loaded the spellings, to the typist alone, and nothing is recorded", async () => {
    await inRoom(async (room, { ana, ben }) => {
      forgetTypoCandidates();
      await startGame(room, ana);
      await settled();
      const name = nameFor(room, 0);
      const before = room.state;
      await enter(room, ben, MISSPELT[roundInitials(room)!]!);
      expect(ben.replies()).toEqual([{ result: "corrected", name }]);
      expect(room.state).toBe(before);
      expect(JSON.stringify(ana.sent)).not.toContain(name);
    });
  });

  it("that is misspelt before the room's isolate holds the spellings waits for them to load, and is offered its correction", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      await settled();
      forgetTypoCandidates();
      await enter(room, ben, MISSPELT[roundInitials(room)!]!);
      expect(ben.replies()).toEqual([{ result: "corrected", name: nameFor(room, 0) }]);
    });
  });

  it("loads the next round's spellings as it starts: its first miss reads no alias", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      await settled();
      forgetTypoCandidates();
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(room.state.phase).toBe("round");
      await settled();
      const { db: counted, trips } = countingDb(db);
      room.env = { ...room.env, DB: counted };
      await enter(room, ben, MISSPELT[roundInitials(room)!]!);
      expect(ben.replies()).toEqual([{ result: "corrected", name: nameFor(room, 0) }]);
      // The match alone: the settings are held from the draw.
      expect(trips.n).toBe(1);
    });
  });

  it("that is no alias is not counted: told to the typist alone, and the room neither saves nor shows it", async () => {
    await inRoom(async (room, { ana, ben, cy }) => {
      await startGame(room, ana);
      const before = room.state;
      const sentToOthers = [ana.sent.length, cy.sent.length];
      await enter(room, ben, "Zq Xvkjqwzp");
      expect(ben.replies()).toEqual([{ result: "not_counted", receipt: RECEIPT }]);
      expect(room.state).toBe(before);
      expect([ana.sent.length, cy.sent.length]).toEqual(sentToOthers);
      expect(await reviews()).toEqual([]);
    });
  });

  it("is refused outside a round, and isn't checked", async () => {
    await inRoom(async (room, { ben }) => {
      const { db: counted, trips } = countingDb(db);
      room.env = { ...room.env, DB: counted };
      await enter(room, ben, "Breaking Bad");
      expect(ben.replies()).toEqual([{ result: "too_late" }]);
      expect(trips.n).toBe(0);
    });
  });

  it("is answered when its check fails, so the typist can send it again", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      room.env = { ...room.env, DB: delayedDb(db, () => Promise.reject(new Error("D1 is down"))) };
      await send(room, ben, { type: "entry", entryId: 41, text: "Anything" });
      expect(ben.sent.at(-1)).toEqual({ type: "entry-refused", entryId: 41, code: "TRY_AGAIN", message: "Couldn't check that. Try again." });
    });
  });
});

describe("a round's deadline", () => {
  it("refuses an entry received from the deadline on, without checking it", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      vi.setSystemTime(deadlineOf(room));
      const { db: counted, trips } = countingDb(db);
      room.env = { ...room.env, DB: counted };
      await enter(room, ben, nameFor(room, 0));
      await enter(room, ben, "Zq Xvkjqwzp");
      expect(ben.replies()).toEqual([{ result: "too_late" }, { result: "too_late" }]);
      expect(trips.n).toBe(0);
    });
  });

  it("ends the round only once the checks of entries received in time are done, and those count", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      const name = nameFor(room, 0);
      vi.setSystemTime(deadlineOf(room) - 1);
      const slow = gate();
      room.env = { ...room.env, DB: delayedDb(db, slow.wait) };
      const entry = enter(room, ben, name);
      vi.setSystemTime(deadlineOf(room) + 5);
      const alarm = room.onAlarm();
      await Promise.resolve();
      expect(room.state.phase).toBe("round");
      slow.open();
      await Promise.all([entry, alarm]);
      expect(room.state.phase).toBe("reveal");
      if (room.state.phase !== "reveal") return;
      expect(room.state.round.names).toEqual([{ ...named(name), finderIds: [ben.seatId()], points: 3 }]);
      expect(ben.replies()).toEqual([{ result: "accepted", receipt: RECEIPT, ...named(name) }]);
    });
  });

  it("ends a round late without eating into its reveal", async () => {
    await inRoom(async (room, { ana }) => {
      await startGame(room, ana);
      const late = deadlineOf(room) + 20_000;
      vi.setSystemTime(late);
      await room.onAlarm();
      expect(room.state.phase).toBe("reveal");
      expect(room.state.deadline).toBe(late + ROUND_REVEAL_MS);
    });
  });

  it("is only ever set again when the alarm comes early: the round runs its full time", async () => {
    await inRoom(async (room, { ana }, storage) => {
      await startGame(room, ana);
      vi.setSystemTime(deadlineOf(room) - 1_000);
      await room.onAlarm();
      expect(room.state.phase).toBe("round");
      expect(await storage.getAlarm()).toBe(deadlineOf(room));
    });
  });

  it("passes when paused just after it: entries are still refused, the round waits, and the alarm doesn't loop", async () => {
    await inRoom(async (room, { ana, ben }, storage) => {
      await startGame(room, ana);
      const deadline = deadlineOf(room);
      vi.setSystemTime(deadline + 100);
      await enter(room, ben, nameFor(room, 0));
      await send(room, ana, { type: "pause" });
      vi.setSystemTime(deadline + 200);
      await enter(room, ben, nameFor(room, 1));
      expect(ben.replies()).toEqual([{ result: "too_late" }, { result: "too_late" }]);

      await room.onAlarm();
      expect(room.state.phase).toBe("round");
      expect(await storage.getAlarm()).toBe(Date.now() + idleTtlMs("round"));

      await send(room, ana, { type: "resume" });
      expect(await storage.getAlarm()).toBe(Date.now());
      await room.onAlarm();
      expect(room.state.phase).toBe("reveal");
      expect(room.state.phase === "reveal" && room.state.round.names).toEqual([]);
    });
  });

  it("lists the famous names nobody found as the reveal's misses, the found ones left out", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      const [first, second, third] = NAMES_BY_INITIALS[roundInitials(room)!]!;
      await enter(room, ben, second!);
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(room.state.phase === "reveal" && room.state.round.misses).toEqual([
        named(first!),
        named(third!),
      ]);
    });
  });

  it("ends the round without misses when the index fails", async () => {
    await inRoom(async (room, { ana }) => {
      await startGame(room, ana);
      vi.setSystemTime(deadlineOf(room));
      room.env = { ...room.env, DB: delayedDb(db, () => Promise.reject(new Error("D1 is down"))) };
      await room.onAlarm();
      expect(room.state.phase === "reveal" && room.state.round.misses).toEqual([]);
    });
  });

  it("ends the round without misses when the index is too slow, and doesn't wait past a stuck check", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(deadlineOf(room) - 1);
      room.env = { ...room.env, DB: delayedDb(db, () => new Promise(() => {})) };
      const entry = enter(room, ben, "Anything");
      vi.setSystemTime(deadlineOf(room));
      const alarm = room.onAlarm();
      await vi.advanceTimersByTimeAsync(ENTRY_CHECK_TIMEOUT_MS + MISSES_TIMEOUT_MS);
      await Promise.all([entry, alarm]);
      expect(room.state.phase === "reveal" && room.state.round.misses).toEqual([]);
      expect(ben.ofType("entry-refused").map((refused) => refused.code)).toEqual(["TRY_AGAIN"]);
    });
  });
});

describe("a reveal", () => {
  /** Ben found the round's best-known name and typed one that didn't count; the round is revealed. */
  async function revealed(room: RoomInternals, { ana, ben }: { ana: Socket; ben: Socket }) {
    await startGame(room, ana);
    await enter(room, ben, nameFor(room, 0));
    await enter(room, ben, "Zq Xvkjqwzp");
    vi.setSystemTime(deadlineOf(room));
    await room.onAlarm();
    await db.prepare("DELETE FROM entry_reviews").run();
  }

  it("moves on to the next round by itself, or when the host says so", async () => {
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(room.state.phase === "round" && room.state.round.index).toBe(1);
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      await send(room, seats.ben, { type: "next" });
      expect(room.state.phase).toBe("reveal");
      await send(room, seats.ana, { type: "next" });
      expect(room.state.phase === "round" && room.state.round.index).toBe(2);
    });
  });

  it("takes a report by the receipt of an entry made under the round's initials, into the review queue", async () => {
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      const [found, notCounted] = seats.ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      expect(await report(room, seats.ben, notCounted!)).toEqual(ACCEPTED);
      expect(await report(room, seats.cy, found!)).toEqual(ACCEPTED);
      expect(await reviews()).toEqual([
        { reason: "should_count", initials: roundInitials(room), entry: "zq xvkjqwzp", entity_id: null, occurrences: 1 },
        { reason: "should_not_count", initials: roundInitials(room), entry: nameFor(room, 0).toLowerCase(), entity_id: entityIds[nameFor(room, 0)], occurrences: 1 },
      ]);
    });
  });

  it("reports an entity named by the text its typist typed, not the label it counted as", async () => {
    await inRoom(async (room, seats) => {
      await startGame(room, seats.ana);
      const typed = `${nameFor(room, 0)}!`;
      await enter(room, seats.ben, typed);
      expect(seats.ben.replies()).toEqual([{ result: "accepted", receipt: RECEIPT, ...named(nameFor(room, 0)) }]);
      const [found] = seats.ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(await report(room, seats.ben, found!)).toEqual(ACCEPTED);
      expect(await reviews()).toEqual([{ reason: "should_not_count", initials: roundInitials(room), entry: typed.toLowerCase(), entity_id: entityIds[nameFor(room, 0)], occurrences: 1 }]);
    });
  });

  it("refuses a receipt from another room's round, though under the same initials", async () => {
    const receiptsByInitials: Record<string, string> = {};
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      for (const _ of GAME_INITIALS) {
        await enter(room, ben, "Zq Xvkjqwzp");
        const reply = ben.replies().at(-1)!;
        receiptsByInitials[roundInitials(room)!] = "receipt" in reply ? reply.receipt : "";
        vi.setSystemTime(deadlineOf(room));
        await room.onAlarm();
        vi.setSystemTime(deadlineOf(room));
        await room.onAlarm();
      }
    });
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      expect(await report(room, seats.ben, receiptsByInitials[roundInitials(room)!]!)).toEqual(refused(ReportRefusalCode.INVALID_RECEIPT));
      expect(await reviews()).toEqual([]);
    });
  });

  it("refuses a receipt that is forged, or from other initials, and any report outside a reveal", async () => {
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      const [found] = seats.ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      const otherInitials = await signJson(SECRET, { initials: "ZZ", text: "Zq Xvkjqwzp", kind: "should_count" }, "entry-receipt");
      for (const receipt of [otherInitials, `${found}x`]) expect(await report(room, seats.ben, receipt)).toEqual(refused(ReportRefusalCode.INVALID_RECEIPT));
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(await report(room, seats.ben, found!)).toEqual(refused(ReportRefusalCode.OUT_OF_WINDOW));
      expect(await reviews()).toEqual([]);
    });
  });

  it("refuses a player's reports past their entry budget, as it does their entries", async () => {
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      const [found] = seats.ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      const revealAt = Date.now();
      // Spread out so the socket's own limit (3 a second) never applies.
      for (let sent = 0; sent < PLAYER_ENTRY_LIMIT; sent++) {
        vi.setSystemTime(revealAt + sent * 400);
        expect(await report(room, seats.ben, found!)).toEqual(ACCEPTED);
      }
      expect(await report(room, seats.ben, found!)).toEqual(refused(ReportRefusalCode.RATE_LIMITED));
    });
  });

  it("tells the player to try again, queueing nothing, when the report can't be queued or receipts can't be read", async () => {
    await inRoom(async (room, seats) => {
      await revealed(room, seats);
      const [found] = seats.ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      const working = room.env;
      room.env = { ...working, DB: delayedDb(db, () => Promise.reject(new Error("D1 is down"))) };
      expect(await report(room, seats.ben, found!)).toEqual(refused(ReportRefusalCode.TRY_AGAIN));
      room.env = { ...working, PROGRESS_SECRET: undefined } as Env;
      expect(await report(room, seats.ben, found!)).toEqual(refused(ReportRefusalCode.TRY_AGAIN));
      expect(await reviews()).toEqual([]);
    });
  });
});

describe("the game's seats", () => {
  it("turn a newcomer away during a game; they watch it as the stage screen does and join in the lobby", async () => {
    await inRoom(async (room, { ana }) => {
      await startGame(room, ana);
      const token = newToken();
      const dee = await join(room, "dee", token);
      expect(dee.ofType("error")).toEqual([{ type: "error", code: "GAME_IN_PROGRESS", message: "Game in progress. You'll be in the next one." }]);
      expect(dee.conn.state).toEqual({ role: "waiting" });
      expect(dee.ofType("view").at(-1)!.view).toMatchObject({ me: null, phase: "round" });
      expect(room.state.order).toHaveLength(3);

      await send(room, ana, { type: "end" });
      await send(room, ana, { type: "again" });
      expect(dee.ofType("view").at(-1)!.view).toMatchObject({ me: null, phase: "lobby" });
      await send(room, dee, { type: "join", token, name: "dee" });
      expect(room.state.order).toHaveLength(4);
    });
  });

  it("keep a player who reconnects mid-round in their seat, with their finds and score", async () => {
    await inRoom(async (room, { ana, ben }) => {
      const token = newToken();
      const dee = await join(room, "dee", token);
      await startGame(room, ana);
      const name = nameFor(room, 0);
      await enter(room, dee, name);
      openSockets = openSockets.filter((open) => open !== dee);
      await room.onClose(dee.conn);
      expect(room.state.players[dee.seatId()]!.connected).toBe(false);
      const back = await join(room, "dee-again", token);
      expect(back.seatId()).toBe(dee.seatId());
      expect(back.ofType("view").at(-1)!.view.round!.myFinds).toEqual([named(name)]);
      await enter(room, back, name);
      expect(back.replies()).toEqual([{ result: "already_found", ...named(name) }]);
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      expect(room.state.players[dee.seatId()]!.score).toBe(4);
      expect(ben.ofType("view").at(-1)!.view.players.find((player) => player.id === dee.seatId())!.score).toBe(4);
    });
  });

  it("let the host end the game early, straight to the leaderboard; nobody else", async () => {
    await inRoom(async (room, { ana, ben }) => {
      await startGame(room, ana);
      await send(room, ben, { type: "end" });
      expect(room.state.phase).toBe("round");
      await send(room, ana, { type: "end" });
      expect(room.state.phase).toBe("final");
      expect(ana.ofType("view").at(-1)!.view.standings).toHaveLength(3);
    });
  });
});

describe("maintenance", () => {
  it("refuses a start, an entry and a report while writes are paused, checking and queueing nothing", async () => {
    await inRoom(async (room, { ana, ben }) => {
      const paused = () => (room.env = { ...room.env, MAINTENANCE: "writes" } as Env);
      const resumed = () => (room.env = { ...room.env, MAINTENANCE: undefined } as Env);
      paused();
      await send(room, ana, { type: "start" });
      expect(ana.sent.at(-1)).toEqual({ type: "error", code: "TRY_AGAIN", message: BACK_SOON });
      expect(room.state.phase).toBe("lobby");

      resumed();
      await startGame(room, ana);
      await enter(room, ben, "Zq Xvkjqwzp");
      const [receipt] = ben.replies().map((reply) => ("receipt" in reply ? reply.receipt : ""));
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      await db.prepare("DELETE FROM entry_reviews").run();

      paused();
      expect(await report(room, ben, receipt!)).toEqual({ type: "report-refused", code: ReportRefusalCode.MAINTENANCE, message: BACK_SOON });
      vi.setSystemTime(deadlineOf(room));
      await room.onAlarm();
      const { db: counted, trips } = countingDb(db);
      room.env = { ...room.env, DB: counted };
      await send(room, ben, { type: "entry", entryId: 77, text: "Zq Xvkjqwzp" });
      expect(ben.sent.at(-1)).toEqual({ type: "entry-refused", entryId: 77, code: "TRY_AGAIN", message: BACK_SOON });
      expect(trips.n).toBe(0);
      expect(await reviews()).toEqual([]);
    });
  });
});

describe("entry limits", () => {
  it("hold a player to PLAYER_ENTRY_LIMIT entries a window, and refuse the rest unchecked", async () => {
    await inRoom(async (room, { ana, ben, cy }) => {
      await send(room, ana, { type: "settings", roundMs: 120_000 });
      await startGame(room, ana);
      // Spread out so the socket's own limit (3 a second) never applies.
      for (let sent = 0; sent < PLAYER_ENTRY_LIMIT; sent++) {
        vi.setSystemTime(START + sent * 400);
        await enter(room, ben, "1");
      }
      await send(room, ben, { type: "entry", entryId: 999, text: "Anything" });
      expect(ben.sent.at(-1)).toEqual({ type: "entry-refused", entryId: 999, code: "RATE_LIMITED", message: TOO_FAST });
      await enter(room, cy, "1");
      expect(cy.replies()).toEqual([{ result: "not_counted", receipt: RECEIPT }]);
      vi.setSystemTime(START + ENTRY_WINDOW_MS);
      await enter(room, ben, "1");
      expect(ben.replies().at(-1)).toEqual({ result: "not_counted", receipt: RECEIPT });
    });
  });

  it("hold the whole room to ROOM_ENTRY_LIMIT entries a window", async () => {
    await inRoom(async (room, { ana, ben, cy }) => {
      const seats = [ana, ben, cy];
      for (let more = 0; more < 3; more++) seats.push(await join(room, `extra${more}`));
      await startGame(room, ana);
      // Each seat sends fewer than its own limit, and slowly enough for its socket's.
      for (let sent = 0; sent < ROOM_ENTRY_LIMIT; sent++) {
        vi.setSystemTime(START + sent * 190);
        await enter(room, seats[sent % seats.length]!, "1");
      }
      await send(room, ana, { type: "entry", entryId: 999, text: "Anything" });
      expect(ana.sent.at(-1)).toEqual({ type: "entry-refused", entryId: 999, code: "RATE_LIMITED", message: TOO_FAST });
    });
  });
});
