// The Room Durable Object: what it saves, who it seats, and which messages it takes.
import { DEFAULT_LEVELS, type RoundsRoom, initialRoundsRoom, toRoundsView } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAILED_QUERY_PARAMETERS, count, countingDb, db, failQuery, makePlayer, newToken, signInWithGoogle } from "./helpers";

type RoomInternals = { state: RoundsRoom; onMessage: (conn: unknown, raw: string) => Promise<void> };
/** What partyserver calls with an error a Room handler threw, or one on a socket. */
type RoomErrorHooks = { onException: (error: unknown) => void | Promise<void>; onError: (conn: unknown, error: unknown) => void | Promise<void> };
/** The handlers partyserver runs for the runtime; what they throw, partyserver and the runtime print as it is. */
type RoomHandlers = {
  onStart: () => Promise<void>;
  onConnect: (conn: unknown, ctx: { request: Request }) => Promise<void>;
  onMessage: (conn: unknown, raw: string) => Promise<void>;
  onClose: (conn: unknown) => Promise<void>;
  onAlarm: () => Promise<void>;
};
type Sent = { type: string; code?: string; message?: string };

const roomStub = (code: string) => env.Room.get(env.Room.idFromName(code));

/** A socket as the Room sees it: what it was sent, and the seat it holds once it has joined. */
function socket(id: string) {
  const sent: Sent[] = [];
  const conn = { id, state: { role: "pending" } as { role: string; playerId?: string }, send: (message: string) => void sent.push(JSON.parse(message)), close() {}, setState(state: never) { conn.state = state; } };
  return { conn, sent, seatId: () => conn.state.playerId! };
}

async function join(room: RoomInternals, id: string, token: string, name: string) {
  const joined = socket(id);
  await room.onMessage(joined.conn, JSON.stringify({ type: "join", token, name }));
  return joined;
}

describe("a saved room", () => {
  it("is the room again after the Durable Object restarts", async () => {
    const code = "SAVD";
    await runInDurableObject(roomStub(code), async (_room, state) => {
      await state.storage.put("rounds-room", { room: { ...initialRoundsRoom(code), created: true, settings: { roundCount: 7, roundMs: 60_000, levels: ["hard"] } } });
    });
    expect(await (await getServerByName(env.Room, code)).status()).toEqual({ exists: true, phase: "lobby", full: false });
    await runInDurableObject(roomStub(code), async (room) => expect((room as unknown as RoomInternals).state.settings).toEqual({ roundCount: 7, roundMs: 60_000, levels: ["hard"] }));
  });

  it.each([
    ["letters", "OLDS", { roundCount: 7, roundMs: 60_000, letters: { min: 2, max: 3 } }],
    ["no letters", "OLDN", { roundCount: 7, roundMs: 60_000 }],
  ])("saved before rooms picked levels (with %s) plays the default levels, and keeps its other settings", async (_saved, code, settings) => {
    await runInDurableObject(roomStub(code), async (_room, state) => {
      await state.storage.put("rounds-room", { room: { ...initialRoundsRoom(code), created: true, settings } });
    });
    expect(await (await getServerByName(env.Room, code)).status()).toEqual({ exists: true, phase: "lobby", full: false });
    await runInDurableObject(roomStub(code), async (room) => expect((room as unknown as RoomInternals).state.settings).toEqual({ roundCount: 7, roundMs: 60_000, levels: DEFAULT_LEVELS }));
  });

  it("with finds saved when entities carried a label still loads, and keeps those finds", async () => {
    const code = "OLDL";
    const find = { entityId: 1, label: "Robert Plant", alias: "Robert Plant", entityClass: "person" };
    await runInDurableObject(roomStub(code), async (_room, state) => {
      const saved = { ...initialRoundsRoom(code), created: true, phase: "round", initials: ["PX"], round: { index: 0, initials: "PX", playerIds: ["ana"], finds: { ana: [find] } } };
      await state.storage.put("rounds-room", { room: saved });
    });
    expect(await (await getServerByName(env.Room, code)).status()).toEqual({ exists: true, phase: "round", full: false });
    await runInDurableObject(roomStub(code), async (room) => expect((room as unknown as RoomInternals).state).toMatchObject({ round: { finds: { ana: [{ entityId: 1, alias: "Robert Plant" }] } } }));
  });

  it("of the game before this one is not read: its code is free", async () => {
    const code = "CLSC";
    await runInDurableObject(roomStub(code), async (_room, state) => {
      await state.storage.put("room", { room: { code, created: true, phase: "play", settings: { mode: "classic" }, players: {}, order: [] } });
    });
    const room = await getServerByName(env.Room, code);
    expect(await room.status()).toEqual({ exists: false });
    expect(await room.create(code)).toBe(true);
  });
});

describe("Room join (#72)", () => {
  it("never creates a player: an unknown token sits as a guest; a known one takes its account", async () => {
    const code = "JOIN";
    await (await getServerByName(env.Room, code)).create(code);
    const known = await makePlayer("Ada");
    const fresh = newToken();
    const players = await count("players");
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const guest = await join(room, "c1", fresh, "New");
      expect(room.state.players[guest.seatId()]).toMatchObject({ name: "New", accountId: null, friendId: null });
      const ada = await join(room, "c2", known.token, "Ada");
      expect(room.state.players[ada.seatId()]).toMatchObject({ accountId: known.player.account_id, friendId: known.player.friend_code });
    });
    expect(await count("players")).toBe(players);
  });
});

describe("Room avatars (#201)", () => {
  const PHOTO = "https://lh3.googleusercontent.com/a/ada=s96-c";

  it("a seat shows its player's Google photo to the room; a guest's has none", async () => {
    const code = "PHTV";
    await (await getServerByName(env.Room, code)).create(code);
    const ada = await makePlayer("Ada");
    await signInWithGoogle(ada.player.account_id, "room-ada", PHOTO);
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const guest = await join(room, "c1", newToken(), "Gus");
      const signedIn = await join(room, "c2", ada.token, "Ada");
      const shownToGuest = toRoundsView(room.state, guest.seatId(), Date.now()).players;
      expect(shownToGuest.map((seat) => [seat.id, seat.photoUrl])).toEqual([
        [guest.seatId(), null],
        [signedIn.seatId(), PHOTO],
      ]);
    });
  });

  it("a seat taken before the player had a photo shows it once they join again", async () => {
    const code = "PHTF";
    await (await getServerByName(env.Room, code)).create(code);
    const ada = await makePlayer("Ada");
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const first = await join(room, "c1", ada.token, "Ada");
      expect(room.state.players[first.seatId()]!.photoUrl).toBeNull();
      await signInWithGoogle(ada.player.account_id, "room-ada-later", PHOTO);
      const again = await join(room, "c2", ada.token, "Ada");
      expect(room.state.players[again.seatId()]!.photoUrl).toBe(PHOTO);
    });
  });

  it("joining still reads D1 once", async () => {
    const code = "PHTT";
    await (await getServerByName(env.Room, code)).create(code);
    const ada = await makePlayer("Ada");
    await signInWithGoogle(ada.player.account_id, "room-ada-trips", PHOTO);
    await runInDurableObject(roomStub(code), async (instance) => {
      const { db: counted, trips } = countingDb(db);
      (instance as unknown as { env: Env }).env = { ...env, DB: counted } as Env;
      await join(instance as unknown as RoomInternals, "c1", ada.token, "Ada");
      expect(trips.n).toBe(1);
    });
  });
});

describe("Room device tokens", () => {
  it("keeps no raw device token: a seat is found again by its token's hash", async () => {
    const code = "HASH";
    await (await getServerByName(env.Room, code)).create(code);
    const token = newToken();
    await runInDurableObject(roomStub(code), async (instance, state) => {
      const room = instance as unknown as RoomInternals;
      const first = await join(room, "c1", token, "Ada");
      expect((await join(room, "c2", token, "Ada")).seatId()).toBe(first.seatId());
      expect(JSON.stringify(await state.storage.get("rounds-room"))).not.toContain(token);
      expect(JSON.stringify(room.state)).not.toContain(token);
    });
  });
});

describe("Room messages", () => {
  it("the host's settings reach the room; anyone else's are refused", async () => {
    const code = "SETT";
    await (await getServerByName(env.Room, code)).create(code);
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const host = await join(room, "c1", newToken(), "Ada");
      const guest = await join(room, "c2", newToken(), "Bo");
      await room.onMessage(host.conn, JSON.stringify({ type: "settings", roundCount: 8, roundMs: 120_000 }));
      expect(room.state.settings).toEqual({ roundCount: 8, roundMs: 120_000, levels: DEFAULT_LEVELS });
      await room.onMessage(guest.conn, JSON.stringify({ type: "settings", roundCount: 3 }));
      expect(guest.sent.at(-1)).toEqual({ type: "error", code: "NOT_HOST", message: "Only the host can change settings." });
      expect(room.state.settings.roundCount).toBe(8);
    });
  });

  it("a message the room doesn't take changes nothing", async () => {
    const code = "STRT";
    await (await getServerByName(env.Room, code)).create(code);
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const host = await join(room, "c1", newToken(), "Ada");
      await join(room, "c2", newToken(), "Bo");
      const before = room.state;
      await room.onMessage(host.conn, JSON.stringify({ type: "start", initials: ["BB", "SM", "KP"] }));
      expect(host.sent.at(-1)).toEqual({ type: "error", code: "BAD_MESSAGE", message: "Invalid message." });
      expect(room.state).toBe(before);
    });
  });

  it("a socket that hasn't joined can only join", async () => {
    const code = "PEND";
    await (await getServerByName(env.Room, code)).create(code);
    await runInDurableObject(roomStub(code), async (instance) => {
      const stranger = socket("c1");
      await (instance as unknown as RoomInternals).onMessage(stranger.conn, JSON.stringify({ type: "pause" }));
      expect(stranger.sent).toEqual([{ type: "error", code: "UNKNOWN_PLAYER", message: "Join the room first." }]);
    });
  });
});

describe("Room errors", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("logs what a handler threw, or a socket's error, without a failed query's parameters", async () => {
    const code = "RRRS";
    await (await getServerByName(env.Room, code)).create(code);
    const failedQuery = await failQuery();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomErrorHooks;
      await room.onException(failedQuery);
      await room.onError(socket("c1").conn, failedQuery);
    });

    const lines = logged.mock.calls.map((args) => args.map(String).join(" "));
    expect(lines).toEqual([expect.stringMatching(/^Room handler failed: Failed query: insert into "identities"/), expect.stringMatching(/^Room socket failed: Failed query: insert into "identities"/)]);
    for (const parameter of FAILED_QUERY_PARAMETERS) expect(lines.join("\n")).not.toContain(parameter);
  });
});

describe("Room handler failures", () => {
  afterEach(() => void vi.restoreAllMocks());

  /** Runs a handler that fails with a failed query: what it rethrows and what is logged carry none of the query's parameters. */
  async function expectFailureWithoutParameters(label: string, run: () => Promise<void>) {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const thrown: unknown = await run().then(() => null, (e: unknown) => e);
    expect(thrown, label).toBeInstanceOf(Error);
    const printed = [String((thrown as Error).stack), ...logged.mock.calls.map((args) => args.map(String).join(" "))].join("\n");
    expect(printed).toMatch(new RegExp(`^${label}: Failed query: insert into "identities"`, "m"));
    for (const parameter of FAILED_QUERY_PARAMETERS) expect(printed, label).not.toContain(parameter);
    logged.mockRestore();
  }

  it("rethrow what they threw without a failed query's parameters, logged through the log owner", async () => {
    const code = "RRRT";
    await (await getServerByName(env.Room, code)).create(code);
    const failedQuery = await failQuery();
    await runInDurableObject(roomStub(code), async (instance, state) => {
      const room = instance as unknown as RoomHandlers & RoomInternals;
      const seated = await join(room, "c1", newToken(), "Ada");
      const storage = state.storage as unknown as Record<"get" | "put" | "deleteAll", () => Promise<unknown>>;
      for (const method of ["get", "put", "deleteAll"] as const) vi.spyOn(storage, method).mockRejectedValue(failedQuery);
      const stage = { ...socket("c2").conn, send: () => { throw failedQuery; } };

      await expectFailureWithoutParameters("Room start failed", () => room.onStart());
      await expectFailureWithoutParameters("Room connect failed", () => room.onConnect(stage, { request: new Request(`https://initle.test/parties/room/${code}?role=stage`) }));
      await expectFailureWithoutParameters("Room message failed", () => room.onMessage(socket("c3").conn, JSON.stringify({ type: "join", token: newToken(), name: "Ben" })));
      await expectFailureWithoutParameters("Room close failed", () => room.onClose(seated.conn));
      await expectFailureWithoutParameters("Room alarm failed", () => room.onAlarm());
    });
  });
});
