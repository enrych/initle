// A room saved before #94 (accounts named by friend code) is wiped when it starts, not upgraded (#95).
import { initialRoom } from "@initle/core";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { describe, expect, it } from "vitest";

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
});
