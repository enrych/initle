// The Room Durable Object: what it saves, who it seats, and which messages it takes.
import { type RoundsRoom, initialRoundsRoom, sha256Hex } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { describe, expect, it } from "vitest";
import { count, makePlayer, newToken } from "./helpers";

type RoomInternals = { state: RoundsRoom; onMessage: (conn: unknown, raw: string) => Promise<void> };
type Sent = { type: string; code?: string; message?: string };

const AVATAR = "🦊";
const roomStub = (code: string) => env.Room.get(env.Room.idFromName(code));

/** A socket as the Room sees it: what it was sent, and the seat it holds once it has joined. */
function socket(id: string) {
  const sent: Sent[] = [];
  const conn = { id, state: { role: "pending" } as { role: string; playerId?: string }, send: (message: string) => void sent.push(JSON.parse(message)), close() {}, setState(state: never) { conn.state = state; } };
  return { conn, sent, seatId: () => conn.state.playerId! };
}

async function join(room: RoomInternals, id: string, token: string, name: string) {
  const joined = socket(id);
  await room.onMessage(joined.conn, JSON.stringify({ type: "join", token, name, avatar: AVATAR }));
  return joined;
}

describe("a saved room", () => {
  it("is the room again after the Durable Object restarts", async () => {
    const code = "SAVD";
    await runInDurableObject(roomStub(code), async (_room, state) => {
      await state.storage.put("rounds-room", { room: { ...initialRoundsRoom(code), created: true, settings: { roundCount: 7, roundMs: 60_000 } } });
    });
    expect(await (await getServerByName(env.Room, code)).status()).toEqual({ exists: true, phase: "lobby", players: 0, full: false });
    await runInDurableObject(roomStub(code), async (room) => expect((room as unknown as RoomInternals).state.settings).toEqual({ roundCount: 7, roundMs: 60_000 }));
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
    expect(await count("devices", "token_hash = ?", await sha256Hex(fresh))).toBe(0);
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
      expect(room.state.settings).toEqual({ roundCount: 8, roundMs: 120_000 });
      await room.onMessage(guest.conn, JSON.stringify({ type: "settings", roundCount: 3 }));
      expect(guest.sent.at(-1)).toEqual({ type: "error", code: "NOT_HOST", message: "Only the host can change settings." });
      expect(room.state.settings.roundCount).toBe(8);
    });
  });

  it("a message the room doesn't take changes nothing: no game can be started yet", async () => {
    const code = "STRT";
    await (await getServerByName(env.Room, code)).create(code);
    await runInDurableObject(roomStub(code), async (instance) => {
      const room = instance as unknown as RoomInternals;
      const host = await join(room, "c1", newToken(), "Ada");
      await join(room, "c2", newToken(), "Bo");
      const before = room.state;
      await room.onMessage(host.conn, JSON.stringify({ type: "start" }));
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
