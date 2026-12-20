// A room saved before #94 (accounts named by friend code) is wiped when it starts, not upgraded (#95).
import { type Room as RoomState, initialRoom, reduce } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { describe, expect, it } from "vitest";
import { getPuzzles } from "../src/content";
import { db } from "./helpers";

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
});
