// A player's invite inbox (rooms/invite-inbox.ts) through its RPC methods: what it keeps, the lost-message backstop and
// the push gap, on a controlled clock.
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { LONGEST_IDLE_TTL_MS, MINUTE_MS } from "@initle/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUSH_GAP_MS } from "../src/rooms/inbox-contents";

const START = Date.parse("2027-03-01T12:00:00Z");
const INVITER = 41;

let n = 0;
/** A fresh player's inbox. */
const newInbox = () => env.InviteInbox.getByName(`inbox-test-${++n}-${crypto.randomUUID()}`);
type Inbox = ReturnType<typeof newInbox>;

const storageOf = (inbox: Inbox) =>
  runInDurableObject(inbox, async (_object, state) => ({ keys: (await state.storage.list()).size, alarm: await state.storage.getAlarm() }));

const invite = (id: string, room: string, pushed = false) => ({ id, room, inviterId: INVITER, pushed });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("invite inbox", () => {
  it("keeps nothing until the first invite, and nothing once its last invite leaves", async () => {
    const inbox = newInbox();
    expect(await inbox.listInvites()).toEqual([]);
    expect(await storageOf(inbox)).toEqual({ keys: 0, alarm: null });

    await inbox.receive(invite("a".repeat(20), "BCDF"));
    expect(await inbox.listInvites()).toEqual([{ id: "a".repeat(20), room: "BCDF", inviterId: INVITER, sentAt: START }]);
    expect((await inbox.takeInvite("a".repeat(20)))?.room).toBe("BCDF");
    expect(await inbox.takeInvite("a".repeat(20))).toBeNull();
    expect(await storageOf(inbox)).toEqual({ keys: 0, alarm: null });
  });

  it("lists the newest first, and holds one invite per room", async () => {
    const inbox = newInbox();
    await inbox.receive(invite("a".repeat(20), "BCDF"));
    vi.setSystemTime(START + MINUTE_MS);
    await inbox.receive(invite("b".repeat(20), "GHJK"));
    vi.setSystemTime(START + 2 * MINUTE_MS);
    await inbox.receive(invite("c".repeat(20), "BCDF"));
    expect((await inbox.listInvites()).map((i) => i.id)).toEqual(["c".repeat(20), "b".repeat(20)]);
  });

  it("drops an invite at the room's longest lifetime when the room's end never arrives", async () => {
    const inbox = newInbox();
    await inbox.receive(invite("a".repeat(20), "BCDF"));
    vi.setSystemTime(START + MINUTE_MS);
    await inbox.receive(invite("b".repeat(20), "GHJK"));
    expect((await storageOf(inbox)).alarm).toBe(START + LONGEST_IDLE_TTL_MS);

    vi.setSystemTime(START + LONGEST_IDLE_TTL_MS);
    expect(await runDurableObjectAlarm(inbox)).toBe(true);
    expect((await inbox.listInvites()).map((i) => i.id)).toEqual(["b".repeat(20)]);
    expect((await storageOf(inbox)).alarm).toBe(START + MINUTE_MS + LONGEST_IDLE_TTL_MS);

    vi.setSystemTime(START + MINUTE_MS + LONGEST_IDLE_TTL_MS);
    expect(await runDurableObjectAlarm(inbox)).toBe(true);
    expect(await storageOf(inbox)).toEqual({ keys: 0, alarm: null });
  });

  it("allows one push per inviter in PUSH_GAP_MS, counting only invites that were pushed", async () => {
    const inbox = newInbox();
    expect(await inbox.isPushDue(INVITER)).toBe(true);
    await inbox.receive(invite("a".repeat(20), "BCDF"));
    expect(await inbox.isPushDue(INVITER)).toBe(true);

    await inbox.receive(invite("b".repeat(20), "GHJK", true));
    expect(await inbox.isPushDue(INVITER)).toBe(false);
    expect(await inbox.isPushDue(INVITER + 1)).toBe(true);
    // The gap outlives the invite that started it.
    await inbox.takeInvite("a".repeat(20));
    await inbox.takeInvite("b".repeat(20));
    vi.setSystemTime(START + PUSH_GAP_MS - 1);
    expect(await inbox.isPushDue(INVITER)).toBe(false);
    expect((await storageOf(inbox)).alarm).toBe(START + PUSH_GAP_MS);

    vi.setSystemTime(START + PUSH_GAP_MS);
    expect(await inbox.isPushDue(INVITER)).toBe(true);
    expect(await runDurableObjectAlarm(inbox)).toBe(true);
    expect(await storageOf(inbox)).toEqual({ keys: 0, alarm: null });
  });
});
