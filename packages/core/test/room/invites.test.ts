import { describe, expect, it } from "vitest";
import { CONFIG, INVITE_TTL_MS, emojiAvatar, toRoundsView } from "../../src";
import { RoundsSim } from "../rounds/harness";

const acct = (x: string | number) => ({ accountId: `acct-${x}`, friendId: `F${x}` });
const friend = (n: number) => ({ id: `inv${n}`, ...acct(n), name: `Friend ${n}`, avatar: emojiAvatar("🐼") });

/** Ada's view of the room `later` ms from now. */
const viewAt = (sim: RoundsSim, later: number) => toRoundsView(sim.s, "p1", sim.t + later);

/** A room with Ada (account FA) seated as p1. */
function room(ownerAccountId?: string) {
  const sim = new RoundsSim();
  sim.act({ type: "create", code: "BCDF", ownerAccountId });
  sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: emojiAvatar("🦊"), account: acct("A") });
  return sim;
}

describe("account seats", () => {
  it("second device with the same account takes the seat", () => {
    const sim = room();
    const r = sim.act({ type: "join", playerId: "p1", token: "tok-ada-two", name: "Ada", avatar: emojiAvatar("🦊"), account: acct("A") });
    expect(r.error).toBeUndefined();
    expect(sim.s.order).toEqual(["p1"]);
    expect(sim.s.players.p1!.token).toBe("tok-ada-two");
    // A fresh seat id from the server still lands on the account's seat.
    sim.act({ type: "join", playerId: "p9", token: "tok-ada-three", name: "Ada", avatar: emojiAvatar("🦊"), account: acct("A") });
    expect(sim.s.order).toEqual(["p1"]);
    expect(sim.s.players.p1!.token).toBe("tok-ada-three");
    expect(sim.view("p1").players[0]!.friendId).toBe("FA");
  });

  it("reserved owner becomes host when they arrive", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A" });
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("B") });
    expect(sim.s.hostId).toBe("p2");
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: emojiAvatar("🦊"), account: acct("A") });
    expect(sim.s.ownerId).toBe("p1");
    expect(sim.s.hostId).toBe("p1");
  });

  it("guests have no account", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-guest-xx", name: "Gus", avatar: emojiAvatar("🐼") });
    const v = sim.view("p2");
    expect(v.players.map((p) => p.friendId)).toEqual(["FA", null]);
  });

  it("a kicked account can't rejoin from another device", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("B") });
    sim.act({ type: "kick", playerId: "p1", target: "p2" });
    const r = sim.act({ type: "join", playerId: "p3", token: "tok-bo-phone", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("B") });
    expect(r.error?.code).toBe("BANNED");
    expect(sim.s.order).toEqual(["p1"]);
  });
});

describe("invites", () => {
  it("a guest seat takes the Worker-verified account when it invites", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF" });
    // Seated before the profile existed: no account on the seat.
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: emojiAvatar("🦊") });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)], inviter: acct("A") });
    expect(sim.s.players.p1!.friendId).toBe("FA");
    expect(sim.s.invites[0]).toMatchObject({ id: "inv1", inviterAccountId: "acct-A" });
    // Never another seat's account.
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼") });
    sim.act({ type: "invite", inviterToken: "tok-bo-xxxx", list: [friend(2)], inviter: acct("A") });
    expect(sim.s.players.p2!.friendId).toBeNull();
  });

  it("invite adds, skips seated and open duplicates, caps at 10", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("1") });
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

  it("notified comes from the Worker's target, only the inviter sees it", () => {
    const sim = room();
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("B") });
    sim.act({ type: "join", playerId: "p3", token: "tok-gus-xxxx", name: "Gus", avatar: emojiAvatar("🐼") });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [{ ...friend(1), notified: true }, friend(2)] });
    expect(sim.s.invites.map((i) => i.notified)).toEqual([true, false]);
    expect(sim.view("p1").invites.map((i) => i.notified)).toEqual([true, false]);
    // Another account and a guest who joined by code: no field at all.
    for (const viewer of ["p2", "p3"]) for (const i of sim.view(viewer).invites) expect("notified" in i).toBe(false);
    // "Start room" invites carry it too.
    const fresh = new RoundsSim();
    fresh.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [{ ...friend(3), notified: true }] });
    expect(fresh.s.invites[0]!.notified).toBe(true);
  });

  it("invite expires in the view after 5 minutes", () => {
    const sim = room();
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)] });
    const at = sim.t;
    expect(viewAt(sim, INVITE_TTL_MS).invites).toEqual([
      { id: "inv1", friendId: "F1", name: "Friend 1", avatar: emojiAvatar("🐼"), status: "open", expiresAt: at + INVITE_TTL_MS, notified: false },
    ]);
    expect(viewAt(sim, INVITE_TTL_MS + 1).invites[0]!.status).toBe("expired");
    // An expired invite no longer holds a place and can be sent again.
    sim.t += INVITE_TTL_MS + 1;
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [{ ...friend(1), id: "inv1b" }] });
    expect(sim.view("p1").invites).toEqual([{ id: "inv1b", friendId: "F1", name: "Friend 1", avatar: emojiAvatar("🐼"), status: "open", expiresAt: sim.t + INVITE_TTL_MS, notified: false }]);
  });

  it("accepted invite leaves the list once the friend is seated", () => {
    const sim = room();
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1), friend(2)] });
    sim.act({ type: "invite-status", inviteId: "inv1", status: "accepted" });
    sim.act({ type: "invite-status", inviteId: "inv2", status: "declined" });
    expect(sim.view("p1").invites.map((i) => i.status)).toEqual(["accepted", "declined"]);
    sim.act({ type: "join", playerId: "p2", token: "tok-f1-xxxx", name: "Friend 1", avatar: emojiAvatar("🐼"), account: acct("1") });
    expect(sim.view("p1").invites).toMatchObject([{ id: "inv2", friendId: "F2", name: "Friend 2", avatar: emojiAvatar("🐼"), status: "declined" }]);
  });

  it("create with invites records them with the owner as inviter", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [friend(1), friend(2), friend(1)] });
    expect(sim.s.ownerAccountId).toBe("acct-A");
    expect(sim.s.invites.map((i) => [i.friendId, i.inviterAccountId, i.status])).toEqual([
      ["F1", "acct-A", "open"],
      ["F2", "acct-A", "open"],
    ]);
  });

  it("never shows an account id in a view", () => {
    const sim = room("acct-A");
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼"), account: acct("B") });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(1)] });
    for (const viewer of ["p1", "p2", null]) expect(JSON.stringify(sim.view(viewer))).not.toContain("acct-");
  });
});

describe("no stand-in values", () => {
  it("an invite from a seat without an account has no inviter account", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", invites: [friend(1)] });
    expect(sim.s.invites[0]!.inviterAccountId).toBeNull();
    sim.act({ type: "join", playerId: "p1", token: "tok-gus-xxxx", name: "Gus", avatar: emojiAvatar("🐼") });
    sim.act({ type: "invite", inviterToken: "tok-gus-xxxx", list: [friend(2)] });
    expect(sim.s.invites.find((i) => i.id === "inv2")!.inviterAccountId).toBeNull();
  });

  it("an invite from a token with no seat is refused to nobody in particular", () => {
    const sim = room();
    expect(sim.act({ type: "invite", inviterToken: "nope", list: [friend(1)] }).error?.to).toBeNull();
  });
});
