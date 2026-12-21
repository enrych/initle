// A room saved before #94 (accounts named by friend code) is wiped when it starts, not upgraded (#95).
import { type Room as RoomState, initialRoom, reduce, sha256Hex } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { describe, expect, it, vi } from "vitest";
import { getPuzzles } from "../src/catalogue/puzzles";
import { count, db, forgetCaches, makePlayer, newToken } from "./helpers";

describe("Room restore", () => {
  it("forgets a room saved in the old format and starts empty: no state, no alarm", async () => {
    const code = "OLDF";
    const stub = env.Room.get(env.Room.idFromName(code));
    const saved = {
      ...initialRoom(code),
      created: true,
      ownerFriendId: "FA",
      players: { p1: { id: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊", friendId: "FA", score: 0, connected: false, joinedAt: 1 } },
      order: ["p1"],
    };
    await runInDurableObject(stub, async (_room, state) => {
      await state.storage.put("room", { room: saved, gameStartedAt: 1 });
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    const room = await getServerByName(env.Room, code);
    expect(await room.status()).toMatchObject({ exists: false, players: 0 });
    await runInDurableObject(stub, async (_room, state) => {
      expect(await state.storage.get("room")).toBeUndefined();
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it("restores a room saved in the current format", async () => {
    const code = "NEWF";
    const stub = env.Room.get(env.Room.idFromName(code));
    await runInDurableObject(stub, async (_room, state) => {
      await state.storage.put("room", { room: { ...initialRoom(code), created: true } });
    });
    expect(await (await getServerByName(env.Room, code)).status()).toMatchObject({ exists: true });
  });

  it("a race saved before it kept its puzzles (#103) fetches its pool's puzzles once, by id, and plays on", async () => {
    const code = "RACF";
    let s: RoomState = initialRoom(code);
    const step = (a: Parameters<typeof reduce>[1]) => (s = reduce(s, a, 1000).state);
    step({ type: "create", code });
    step({ type: "join", playerId: "p1", token: "tok-p1-xxxxxxxx", name: "Ada", avatar: "🦊" });
    step({ type: "join", playerId: "p2", token: "tok-p2-xxxxxxxx", name: "Bo", avatar: "🦊" });
    step({ type: "settings", playerId: "p1", mode: "race", packs: ["idioms"] });
    step({ type: "start", playerId: "p1", items: await getPuzzles(db, ["idioms-1", "idioms-2", "idioms-3"]), seed: 1 });
    const { items: _items, ...old } = s.race!;
    const saved = { ...s, race: old };
    const stub = env.Room.get(env.Room.idFromName(code));
    await runInDurableObject(stub, async (_room, state) => state.storage.put("room", { room: saved }));
    expect(await (await getServerByName(env.Room, code)).status()).toMatchObject({ exists: true, mode: "race" });
    await runInDurableObject(stub, async (room) => {
      const race = (room as unknown as { state: RoomState }).state.race!;
      expect(race.pool).toEqual(["idioms-1", "idioms-2", "idioms-3"]);
      expect(race.items!.map((i) => i.id).sort()).toEqual(race.pool);
    });
  });

  it("D1 down at the start: the host is told to try again, and the room stays as it was", async () => {
    const code = "DOWN";
    const stub = env.Room.get(env.Room.idFromName(code));
    const room0 = await getServerByName(env.Room, code);
    await room0.create(code);
    await runInDurableObject(stub, async (room) => {
      const r = room as unknown as {
        env: Env;
        state: RoomState;
        drawPuzzles: (ids: string[], n: number, family: boolean) => Promise<unknown>;
        onMessage: (conn: unknown, raw: string) => Promise<void>;
      };
      const broken = { prepare: () => { throw new Error("D1 is down"); }, batch: () => Promise.reject(new Error("D1 is down")) } as unknown as D1Database;
      const real = r.env.DB;
      r.env = { ...r.env, DB: broken };
      forgetCaches(); // nothing cached: the draw must reach D1
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await r.drawPuzzles(["idioms"], 5, false)).toBe("failed");
      // A host's start over the socket: an error to them, no state change.
      const sent: string[] = [];
      const conn = { id: "c1", state: { role: "player", playerId: "p1" }, send: (m: string) => sent.push(m), setState() {}, close() {} };
      r.state = { ...r.state, hostId: "p1", players: { ...r.state.players }, order: [...r.state.order] };
      const before = JSON.stringify(r.state);
      await r.onMessage(conn, JSON.stringify({ type: "start" }));
      expect(sent.map((m) => JSON.parse(m))).toContainEqual({ type: "error", code: "TRY_AGAIN", message: "Couldn't load puzzles, try again." });
      expect(JSON.stringify(r.state)).toBe(before);
      expect(error).toHaveBeenCalledWith("Drawing puzzles failed", expect.any(Error));
      r.env = { ...r.env, DB: real };
      expect(await r.drawPuzzles(["idioms"], 5, false)).toMatchObject({ items: expect.any(Array) });
      vi.restoreAllMocks();
    });
  });
});

describe("Room join (#72)", () => {
  it("never creates a player: an unknown token sits as a guest; a known one takes its account", async () => {
    const code = "JOIN";
    await (await getServerByName(env.Room, code)).create(code);
    const known = await makePlayer("Ada");
    const fresh = newToken();
    const players = await count("players");
    await runInDurableObject(env.Room.get(env.Room.idFromName(code)), async (room) => {
      const r = room as unknown as { state: RoomState; onMessage: (conn: unknown, raw: string) => Promise<void> };
      const join = async (id: string, token: string, name: string) => {
        const conn = { id, state: { role: "pending" }, send() {}, close() {}, setState(s: unknown) { conn.state = s as never; } };
        await r.onMessage(conn, JSON.stringify({ type: "join", token, name, avatar: "🦊" }));
        return r.state.players[(conn.state as unknown as { playerId: string }).playerId]!;
      };
      expect(await join("c1", fresh, "New")).toMatchObject({ name: "New", accountId: null, friendId: null });
      expect(await join("c2", known.token, "Ada")).toMatchObject({ accountId: known.player.account_id, friendId: known.player.friend_code });
    });
    expect(await count("players")).toBe(players);
    expect(await count("devices", "token_hash = ?", await sha256Hex(fresh))).toBe(0);
  });
});

describe("Room device tokens", () => {
  const joinIn = (r: { onMessage: (conn: unknown, raw: string) => Promise<void> }) => async (id: string, token: string) => {
    const conn = { id, state: { role: "pending" }, send() {}, close() {}, setState(s: unknown) { conn.state = s as never; } };
    await r.onMessage(conn, JSON.stringify({ type: "join", token, name: "Ada", avatar: "🦊" }));
    return (conn.state as unknown as { playerId: string }).playerId;
  };

  it("keeps no raw device token: a seat is found again by its token's hash", async () => {
    const code = "HASH";
    await (await getServerByName(env.Room, code)).create(code);
    const token = newToken();
    await runInDurableObject(env.Room.get(env.Room.idFromName(code)), async (room, state) => {
      const r = room as unknown as { state: RoomState; onMessage: (conn: unknown, raw: string) => Promise<void> };
      const join = joinIn(r);
      const seat = await join("c1", token);
      expect(await join("c2", token)).toBe(seat);
      expect(JSON.stringify(await state.storage.get("room"))).not.toContain(token);
      expect(JSON.stringify(r.state)).not.toContain(token);
    });
  });

  it("a room saved with raw tokens stores them hashed when it starts, and its seats are found again", async () => {
    const code = "RAWT";
    const token = newToken();
    let s: RoomState = initialRoom(code);
    const step = (a: Parameters<typeof reduce>[1]) => (s = reduce(s, a, 1000).state);
    step({ type: "create", code });
    step({ type: "join", playerId: "p1", token, name: "Ada", avatar: "🦊" });
    step({ type: "join", playerId: "p2", token: newToken(), name: "Bo", avatar: "🦊" });
    step({ type: "kick", playerId: "p1", target: "p2" });
    const stub = env.Room.get(env.Room.idFromName(code));
    await runInDurableObject(stub, async (_room, state) => state.storage.put("room", { room: s }));
    expect(await (await getServerByName(env.Room, code)).status()).toMatchObject({ exists: true, players: 1 });
    await runInDurableObject(stub, async (room, state) => {
      expect(JSON.stringify(await state.storage.get("room"))).not.toContain(token);
      expect(await joinIn(room as never)("c1", token)).toBe("p1");
    });
  });
});
