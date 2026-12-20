import { describe, expect, it } from "vitest";
import { CONFIG, INVITE_TTL_MS, type Room, legacyFriendCodes, needsAccountUpgrade, restoreRoom, toView, upgradeRoomAccounts } from "../src";
import { Sim } from "./harness";

const acct = (x: string | number) => ({ accountId: `acct-${x}`, friendId: `F${x}` });
const friend = (n: number) => ({ id: `inv${n}`, ...acct(n), name: `Friend ${n}`, avatar: "🐼" });

/** A room with Ada (account FA) seated as p1. */
function room(ownerAccountId?: string) {
  const sim = new Sim();
  sim.act({ type: "create", code: "BCDF", ownerAccountId });
  sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊", account: acct("A") });
  return sim;
}

describe("account seats", () => {
  it("second device with the same account takes the seat", () => {
    const sim = room();
    const r = sim.act({ type: "join", playerId: "p1", token: "tok-ada-two", name: "Ada", avatar: "🦊", account: acct("A") });
    expect(r.error).toBeUndefined();
    expect(sim.s.order).toEqual(["p1"]);
    expect(sim.s.players.p1!.token).toBe("tok-ada-two");
    // A fresh seat id from the server still lands on the account's seat.
    sim.act({ type: "join", playerId: "p9", token: "tok-ada-three", name: "Ada", avatar: "🦊", account: acct("A") });
    expect(sim.s.order).toEqual(["p1"]);
    expect(sim.s.players.p1!.token).toBe("tok-ada-three");
    expect(toView(sim.s, "p1", sim.t).players[0]!.friendId).toBe("FA");
  });

  it("reserved owner becomes host when they arrive", () => {
    const sim = new Sim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A" });
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("B") });
    expect(sim.s.hostId).toBe("p2");
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊", account: acct("A") });
    expect(sim.s.ownerId).toBe("p1");
    expect(sim.s.hostId).toBe("p1");
  });

  it("guests and old saved seats have no account", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-guest-xx", name: "Gus", avatar: "🐼" });
    delete (sim.s.players.p1 as { friendId?: string | null }).friendId;
    const v = toView(sim.s, "p2", sim.t);
    expect(v.players.map((p) => p.friendId)).toEqual([null, null]);
  });

  it("a kicked account can't rejoin from another device", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("B") });
    sim.act({ type: "kick", playerId: "p1", target: "p2" });
    const r = sim.act({ type: "join", playerId: "p3", token: "tok-bo-phone", name: "Bo", avatar: "🐼", account: acct("B") });
    expect(r.error?.code).toBe("BANNED");
    expect(sim.s.order).toEqual(["p1"]);
  });
});

describe("invites", () => {
  it("a guest seat takes the Worker-verified account when it invites", () => {
    const sim = new Sim();
    sim.act({ type: "create", code: "BCDF" });
    // Seated before the profile existed: no account on the seat.
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊" });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)], inviter: acct("A") });
    expect(sim.s.players.p1!.friendId).toBe("FA");
    expect(sim.s.invites[0]).toMatchObject({ id: "inv1", inviterAccountId: "acct-A" });
    // Never another seat's account.
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼" });
    sim.act({ type: "invite", inviterToken: "tok-bo-xxxx", list: [friend(2)], inviter: acct("A") });
    expect(sim.s.players.p2!.friendId).toBeNull();
  });

  it("invite adds, skips seated and open duplicates, caps at 10", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("1") });
    let r = sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1), friend(2), friend(3)] });
    expect(r.error).toBeUndefined();
    expect(sim.s.invites.map((i) => i.friendId)).toEqual(["F2", "F3"]);
    expect(sim.s.invites[0]).toMatchObject({ id: "inv2", status: "open", inviterAccountId: "acct-A", at: sim.t });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [{ ...friend(2), id: "again" }] });
    expect(sim.s.invites.map((i) => i.id)).toEqual(["inv2", "inv3"]);
    // 2 seated + 2 open: room for 6 more.
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [4, 5, 6, 7, 8, 9, 10, 11].map(friend) });
    expect(sim.s.order.length + sim.s.invites.length).toBe(CONFIG.MAX_PLAYERS);
    expect(sim.s.invites.at(-1)!.friendId).toBe("F9");
    r = sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(12)] });
    expect(r.error?.code).toBe("ROOM_FULL");
  });

  it("invite needs a seated inviter", () => {
    const sim = room();
    const r = sim.act({ type: "invite", inviterToken: "nope", list: [friend(1)] });
    expect(r.error?.code).toBe("UNKNOWN_PLAYER");
    expect(sim.s.invites).toEqual([]);
  });

  it("notified comes from the Worker's target, only the inviter sees it; old invites read false", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("B") });
    sim.act({ type: "join", playerId: "p3", token: "tok-gus-xxxx", name: "Gus", avatar: "🐼" });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [{ ...friend(1), notified: true }, friend(2)] });
    expect(sim.s.invites.map((i) => i.notified)).toEqual([true, false]);
    expect(toView(sim.s, "p1", sim.t).invites.map((i) => i.notified)).toEqual([true, false]);
    // Another account and a guest who joined by code: no field at all.
    for (const viewer of ["p2", "p3"]) for (const i of toView(sim.s, viewer, sim.t).invites) expect("notified" in i).toBe(false);
    // Saved before the field existed.
    delete sim.s.invites[0]!.notified;
    expect(toView(sim.s, "p1", sim.t).invites[0]!.notified).toBe(false);
    // "Start room" invites carry it too.
    const fresh = new Sim();
    fresh.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [{ ...friend(3), notified: true }] });
    expect(fresh.s.invites[0]!.notified).toBe(true);
  });

  it("invite expires in the view after 5 minutes", () => {
    const sim = room();
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)] });
    const at = sim.t;
    expect(toView(sim.s, "p1", sim.t + INVITE_TTL_MS).invites).toEqual([
      { id: "inv1", friendId: "F1", name: "Friend 1", avatar: "🐼", status: "open", expiresAt: at + INVITE_TTL_MS, notified: false },
    ]);
    expect(toView(sim.s, "p1", sim.t + INVITE_TTL_MS + 1).invites[0]!.status).toBe("expired");
    // An expired invite no longer holds a place and can be sent again.
    sim.t += INVITE_TTL_MS + 1;
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [{ ...friend(1), id: "inv1b" }] });
    expect(toView(sim.s, "p1", sim.t).invites).toEqual([{ id: "inv1b", friendId: "F1", name: "Friend 1", avatar: "🐼", status: "open", expiresAt: sim.t + INVITE_TTL_MS, notified: false }]);
  });

  it("accepted invite leaves the list once the friend is seated", () => {
    const sim = room();
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1), friend(2)] });
    sim.act({ type: "invite-status", inviteId: "inv1", status: "accepted" });
    sim.act({ type: "invite-status", inviteId: "inv2", status: "declined" });
    expect(toView(sim.s, "p1", sim.t).invites.map((i) => i.status)).toEqual(["accepted", "declined"]);
    sim.act({ type: "join", playerId: "p2", token: "tok-f1-xxxx", name: "Friend 1", avatar: "🐼", account: acct("1") });
    expect(toView(sim.s, "p1", sim.t).invites).toMatchObject([{ id: "inv2", friendId: "F2", name: "Friend 2", avatar: "🐼", status: "declined" }]);
  });

  it("create with invites records them with the owner as inviter", () => {
    const sim = new Sim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [friend(1), friend(2), friend(1)] });
    expect(sim.s.ownerAccountId).toBe("acct-A");
    expect(sim.s.invites.map((i) => [i.friendId, i.inviterAccountId, i.status])).toEqual([
      ["F1", "acct-A", "open"],
      ["F2", "acct-A", "open"],
    ]);
  });

  it("never shows an account id in a view", () => {
    const sim = room("acct-A");
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("B") });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)] });
    for (const viewer of ["p1", "p2", ""]) expect(JSON.stringify(toView(sim.s, viewer, sim.t))).not.toContain("acct-");
  });
});

describe("rooms saved before M2 (#94)", () => {
  /** A room as the previous version saved it: accounts by friend code. */
  function legacy(): Room {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼", account: acct("B") });
    sim.act({ type: "join", playerId: "p3", token: "tok-gus-xxxx", name: "Gus", avatar: "🐼" });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)] });
    const s = structuredClone(sim.s) as unknown as Record<string, unknown> & Room;
    for (const p of Object.values(s.players)) delete p.accountId;
    s.invites = s.invites.map(({ accountId: _a, inviterAccountId: _i, ...i }) => ({ ...i, inviterFriendId: "FA" })) as unknown as Room["invites"];
    const { ownerAccountId: _o, bannedAccounts: _b, ...old } = s;
    return { ...old, ownerFriendId: "FA", bannedFriends: ["FZ", "GONE99"] } as unknown as Room;
  }

  it("names every account it holds, once", () => {
    const s = restoreRoom(legacy(), "BCDF");
    expect(needsAccountUpgrade(s)).toBe(true);
    expect(legacyFriendCodes(s).sort()).toEqual(["F1", "FA", "FB", "FZ", "GONE99"]);
  });

  it("upgrades seats, invites, owner and bans to account ids; a code without an account leaves a guest", () => {
    const accounts = new Map([["FA", "acct-A"], ["FB", "acct-B"], ["F1", "acct-1"], ["FZ", "acct-Z"]]);
    const up = upgradeRoomAccounts(restoreRoom(legacy(), "BCDF"), accounts);
    expect(needsAccountUpgrade(up)).toBe(false);
    expect(Object.values(up.players).map((p) => [p.accountId, p.friendId])).toEqual([["acct-A", "FA"], ["acct-B", "FB"], [null, null]]);
    expect(up.invites.map((i) => [i.accountId, i.friendId, i.inviterAccountId])).toEqual([["acct-1", "F1", "acct-A"]]);
    expect(up.ownerAccountId).toBe("acct-A");
    expect(up.bannedAccounts).toEqual(["acct-Z"]);
    expect("ownerFriendId" in up || "bannedFriends" in up).toBe(false);
    // The upgraded room plays on: the same account on a new device takes its seat.
    const sim = new Sim();
    sim.s = up;
    sim.act({ type: "join", playerId: "p9", token: "tok-ada-phone", name: "Ada", avatar: "🦊", account: acct("A") });
    expect(sim.s.order).toEqual(["p1", "p2", "p3"]);
    // An unknown deleted account: the seat stays as a guest seat.
    const lost = upgradeRoomAccounts(restoreRoom(legacy(), "BCDF"), new Map());
    expect(Object.values(lost.players).map((p) => p.accountId)).toEqual([null, null, null]);
  });

  it("a room saved by this version needs nothing", () => {
    expect(needsAccountUpgrade(restoreRoom(room("acct-A").s, "BCDF"))).toBe(false);
  });
});
