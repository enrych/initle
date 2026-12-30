// Room invites and push subscriptions through the HTTP API: the responses, byte for byte, and what is stored.
import { env } from "cloudflare:workers";
import { createExecutionContext, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { INVITE_TTL_MS, MINUTE_MS, type RoundsRoom, emojiAvatar } from "@initle/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { count, makePlayer } from "./helpers";

let n = 0;
async function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.151.0.${++n}` };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://initle.test${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as any };
}

afterEach(() => {
  vi.useRealTimers();
});

/** The invites a room's lobby holds. */
const lobbyInvites = (code: string) => runInDurableObject(env.Room.getByName(code), (room) => (room as unknown as { state: RoundsRoom }).state.invites);

/** What a player's inbox keeps: its stored keys and its alarm. */
const inboxStorage = (accountId: string) =>
  runInDurableObject(env.InviteInbox.getByName(accountId), async (_inbox, state) => ({ keys: (await state.storage.list()).size, alarm: await state.storage.getAlarm() }));

async function friends() {
  const host = await makePlayer("Host");
  const guest = await makePlayer("Guest");
  const stranger = await makePlayer("Stranger");
  await call("/api/friends", { method: "POST", token: host.token, body: { code: guest.player.friend_code } });
  return { host, guest, stranger };
}

describe("room invites", () => {
  it("a room started with invites invites only friends, and each invitee sees theirs", async () => {
    const { host, guest, stranger } = await friends();
    const refused = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: [stranger.player.friend_code] } });
    expect(refused).toMatchObject({ status: 400, text: '{"error":"You can only invite friends."}' });
    const tooMany = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: "ABCDEF" } });
    expect(tooMany).toMatchObject({ status: 400, text: '{"error":"Pick up to 9 friends."}' });

    const made = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: [guest.player.friend_code] } });
    expect(made.status).toBe(200);
    expect(made.text).toBe(`{"code":"${made.body.code}","invited":["${guest.player.friend_code}"]}`);

    const list = await call("/api/invites", { token: guest.token });
    expect(list.body.invites).toHaveLength(1);
    const [invite] = list.body.invites;
    expect(Object.keys(invite)).toEqual(["id", "room", "from", "at"]);
    expect(invite).toMatchObject({ room: made.body.code, from: { id: host.player.friend_code, name: "Host", avatar: emojiAvatar("fox") } });
    expect((await call("/api/invites", { token: stranger.token })).text).toBe('{"invites":[]}');
  });

  it("joining takes the invite out of the inbox: answering it again, another player's or an unknown id is not found", async () => {
    const { host, guest, stranger } = await friends();
    const made = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: [guest.player.friend_code] } });
    const id = (await call("/api/invites", { token: guest.token })).body.invites[0].id;

    expect((await call(`/api/invites/${id}/accept`, { method: "POST", token: stranger.token })).text).toBe('{"error":"No such invite."}');
    expect((await call(`/api/invites/${"0".repeat(20)}/accept`, { method: "POST", token: guest.token })).status).toBe(404);
    expect((await call(`/api/invites/nothex/accept`, { method: "POST", token: guest.token })).text).toBe('{"error":"No such invite."}');

    const first = await call(`/api/invites/${id}/accept`, { method: "POST", token: guest.token });
    expect(first).toMatchObject({ status: 200, text: `{"room":"${made.body.code}","status":"accepted"}` });
    expect((await call("/api/invites", { token: guest.token })).text).toBe('{"invites":[]}');
    expect((await call(`/api/invites/${id}/decline`, { method: "POST", token: guest.token })).text).toBe('{"error":"No such invite."}');
    expect((await lobbyInvites(made.body.code)).map((i) => i.status)).toEqual(["accepted"]);
  });

  it("declining takes the invite out of the inbox and tells the lobby", async () => {
    const { host, guest } = await friends();
    const made = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: [guest.player.friend_code] } });
    const id = (await call("/api/invites", { token: guest.token })).body.invites[0].id;
    expect((await call(`/api/invites/${id}/decline`, { method: "POST", token: guest.token })).text).toBe(`{"room":"${made.body.code}","status":"declined"}`);
    expect((await call("/api/invites", { token: guest.token })).text).toBe('{"invites":[]}');
    expect((await lobbyInvites(made.body.code)).map((i) => i.status)).toEqual(["declined"]);
  });

  it("an invite stays as long as its room, past the lobby's hold on a place, and leaves when the room ends", async () => {
    const { host, guest } = await friends();
    const made = await call("/api/rooms", { method: "POST", token: host.token, body: { invite: [guest.player.friend_code] } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + INVITE_TTL_MS + MINUTE_MS);
    expect((await call("/api/invites", { token: guest.token })).body.invites).toHaveLength(1);

    // Nobody came: the room's idle alarm forgets it, and the room tells the inbox.
    expect(await runDurableObjectAlarm(env.Room.getByName(made.body.code))).toBe(true);
    expect((await call(`/api/rooms/${made.body.code}`)).text).toBe('{"exists":false}');
    expect((await call("/api/invites", { token: guest.token })).text).toBe('{"invites":[]}');
    expect(await inboxStorage(guest.player.account_id)).toEqual({ keys: 0, alarm: null });
  });

  it("inviting into a room needs a real room and a seat in it", async () => {
    const { host, guest } = await friends();
    const body = { friends: [guest.player.friend_code] };
    expect((await call("/api/rooms/ZZZZ/invites", { method: "POST", token: host.token, body })).text).toBe(`{"error":"That room doesn't exist."}`);
    expect((await call("/api/rooms/ab/invites", { method: "POST", token: host.token, body })).status).toBe(404);
    const made = await call("/api/rooms", { method: "POST", token: host.token, body: {} });
    const unseated = await call(`/api/rooms/${made.body.code}/invites`, { method: "POST", token: host.token, body });
    expect(unseated.status).toBe(400);
    expect((await call(`/api/rooms/${made.body.code}/invites`, { method: "POST", token: host.token, body: { friends: [] } })).text).toBe('{"invited":[]}');
  });
});

const KEY = "B" + "A".repeat(86);
const AUTH = "A".repeat(22);
const sub = (k: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/pin-${n}-${k}`, keys: { p256dh: KEY, auth: AUTH } });

describe("push subscriptions", () => {
  it("saves a valid subscription, refuses a bad one, keeps the newest 10, and deletes only its own", async () => {
    const { player, token } = await makePlayer("Pusher");
    const other = await makePlayer("Other");
    expect((await call("/api/push/key")).text).toBe(`{"key":"${env.VAPID_PUBLIC_KEY}"}`);
    expect((await call("/api/push", { method: "POST", token, body: { endpoint: "https://evil.example/x", keys: { p256dh: KEY, auth: AUTH } } })).text).toBe(
      '{"error":"Bad push subscription."}',
    );
    const subs = Array.from({ length: 11 }, (_, k) => sub(k));
    for (const s of subs) expect((await call("/api/push", { method: "POST", token, body: s })).text).toBe('{"ok":true}');
    expect(await count("push_subscriptions", "player_id = ?", player.id)).toBe(10);

    expect((await call("/api/push", { method: "DELETE", token, body: {} })).text).toBe('{"error":"Missing endpoint."}');
    expect((await call("/api/push", { method: "DELETE", token: other.token, body: { endpoint: subs[10]!.endpoint } })).text).toBe('{"ok":true}');
    expect(await count("push_subscriptions", "player_id = ?", player.id)).toBe(10);
    await call("/api/push", { method: "DELETE", token, body: { endpoint: subs[10]!.endpoint } });
    expect(await count("push_subscriptions", "player_id = ?", player.id)).toBe(9);
    expect((await call("/api/push", { method: "POST", body: subs[0] })).text).toBe('{"error":"Missing player token."}');
  });
});
