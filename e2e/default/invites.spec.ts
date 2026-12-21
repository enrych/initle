// Room invites and Web Push over HTTP: subscriptions, invites on room create and from a seat, accept (an "X is in"
// push to an absent inviter), decline, a push service answering 410, at most one invite push per inviter and friend
// in 10 minutes, and the lobby's "notified" flag for each invite. The `push` stand-in plays the push service; the
// tests decrypt what the Worker sends. The Worker runs with PUSH_ALLOW_HTTP=1 and a fresh VAPID key pair.
import { CONFIG, INVITE_TTL_MS, ROOM_CODE_RE, SECOND_MS, type View } from "@initle/core";
import { apiClient, createPlayer, okBody, type ApiPlayer } from "../support/api";
import { expect, test } from "../support/fixtures";
import { joinRoom } from "../support/room-bot";
import { GONE_PATH, type PushStub } from "../support/stubs/push";
import { newSubscription, openPush, type Subscription } from "../support/webpush-receiver";

/** The Worker's limit on friends per invite (apps/server/src/rooms/invites.ts MAX_INVITES). */
const MAX_INVITES = 9;
const INVITE_TTL_SECONDS = INVITE_TTL_MS / SECOND_MS;
/** How long a "joined" push may wait at the push service (apps/server/src/rooms/invites.ts JOINED_TTL_SEC). */
const JOINED_TTL_SECONDS = 120;

// One push stand-in port for the Worker: these tests take turns on it.
test.describe.configure({ mode: "default" });

async function createPlayers(baseURL: string, ...names: string[]) {
  return Promise.all(names.map((name) => createPlayer(baseURL, name)));
}

async function befriend(player: ApiPlayer, ...friends: ApiPlayer[]) {
  for (const friend of friends) okBody(await player.api.post("/api/friends", { code: friend.id }), `${player.name} adds ${friend.name}`);
}

async function vapidKey(baseURL: string): Promise<string> {
  return okBody(await apiClient(baseURL).get("/api/push/key"), "the push key").key;
}

async function subscribe(player: ApiPlayer, push: PushStub, path: string) {
  const subscription = await newSubscription(`${push.url}${path}`);
  okBody(await player.api.post("/api/push", { endpoint: subscription.endpoint, keys: subscription.keys }), `${player.name} subscribes`);
  return subscription;
}

/** `player` takes a seat in `code`, reads the room's view once and leaves. */
async function seatView(baseURL: string, player: ApiPlayer, code: string): Promise<View> {
  const bot = await joinRoom(baseURL, code, { name: player.name, token: player.token });
  const view = bot.view();
  bot.close();
  return view;
}

const inviteOf = (view: View, name: string) => view.invites.find((invite) => invite.name === name);

test("push subscriptions: a public key, real push services only, an endpoint belongs to its last saver", async ({ baseURL, push }) => {
  const key = await apiClient(baseURL!).get("/api/push/key");
  expect(key.status).toBe(200);
  expect(Buffer.from(key.body.key, "base64url")).toHaveLength(65);

  const [bo, dee] = await createPlayers(baseURL!, "Bo", "Dee");
  const { keys } = await newSubscription(`${push.url}/bo`);
  expect((await bo.api.post("/api/push", { endpoint: "nope", keys })).status).toBe(400);
  expect((await bo.api.post("/api/push", { endpoint: `${push.url}/bo` })).status).toBe(400);
  // PUSH_ALLOW_HTTP adds only the localhost stand-in: no POST reflector to any other host.
  for (const endpoint of ["https://example.com/x", "https://fcm.googleapis.com.evil.test/x", "http://example.com/x"]) {
    expect((await bo.api.post("/api/push", { endpoint, keys })).status, endpoint).toBe(400);
  }
  const fcm = "https://fcm.googleapis.com/fcm/send/abc";
  expect((await bo.api.post("/api/push", { endpoint: fcm, keys })).status).toBe(200);
  expect((await bo.api.delete("/api/push", { endpoint: fcm })).status).toBe(200);

  // Dee saves Bo's endpoint first, then Bo: an invite to Bo reaches it, one to Dee doesn't.
  await subscribe(dee, push, "/shared");
  const shared = await subscribe(bo, push, "/shared");
  const [ada] = await createPlayers(baseURL!, "Ada");
  await befriend(ada, bo, dee);
  okBody(await ada.api.post("/api/rooms", { invite: [bo.id] }), "invite Bo");
  const invite = await openPush(await push.nextPush("/shared", 0), shared, { pushService: push.url, vapidKey: await vapidKey(baseURL!), ttl: INVITE_TTL_SECONDS });
  expect(invite.title).toBe("Ada invited you to play Initle");
  okBody(await ada.api.post("/api/rooms", { invite: [dee.id] }), "invite Dee");
  await push.waitForStrayPushes();
  expect(push.hits("/shared")).toHaveLength(1);
});

test("inviting on room create needs a player, friends only, and at most nine", async ({ baseURL }) => {
  const [ada, bo, dee] = await createPlayers(baseURL!, "Ada", "Bo", "Dee");
  await befriend(ada, bo);
  expect((await apiClient(baseURL!).post("/api/rooms", { invite: [bo.id] })).status).toBe(401);
  expect((await ada.api.post("/api/rooms", { invite: [dee.id] })).status).toBe(400);
  expect((await ada.api.post("/api/rooms", { invite: Array(MAX_INVITES + 1).fill(bo.id) })).status).toBe(400);
});

test("an invite on room create: pushed, listed for the friend only, and accepting buzzes the absent inviter once", async ({ baseURL, push }) => {
  const [ada, bo, cy] = await createPlayers(baseURL!, "Ada", "Bo", "Cy");
  await befriend(ada, bo, cy);
  const [boSubscription, adaSubscription] = [await subscribe(bo, push, "/bo"), await subscribe(ada, push, "/ada")];
  const open = async (path: string, subscription: Subscription, ttl: number) =>
    openPush(await push.nextPush(path, 0), subscription, { pushService: push.url, vapidKey: await vapidKey(baseURL!), ttl });

  const created = okBody(await ada.api.post("/api/rooms", { invite: [bo.id] }), "create with an invite");
  expect(created.code).toMatch(ROOM_CODE_RE);
  expect(created.invited).toEqual([bo.id]);
  const invite = await open("/bo", boSubscription, INVITE_TTL_SECONDS);
  expect(invite).toMatchObject({
    kind: "invite",
    room: created.code,
    inviteId: expect.any(String),
    title: "Ada invited you to play Initle",
    body: `Classic · ${CONFIG.DEFAULT_ROUNDS} rounds`,
  });

  const listed = okBody(await bo.api.get("/api/invites"), "Bo's invites").invites;
  expect(listed.find((i: { id: string }) => i.id === invite.inviteId)).toMatchObject({ room: created.code, from: { id: ada.id, name: "Ada" } });
  expect(okBody(await cy.api.get("/api/invites"), "Cy's invites").invites).toEqual([]);
  expect((await cy.api.post(`/api/invites/${invite.inviteId}/accept`)).status).toBe(404);
  expect((await cy.api.post(`/api/invites/${invite.inviteId}/decline`)).status).toBe(404);

  // Bo accepts while Ada has no socket in the room: Ada gets "Bo is in".
  expect(okBody(await bo.api.post(`/api/invites/${invite.inviteId}/accept`), "accept").room).toBe(created.code);
  const joined = await open("/ada", adaSubscription, JOINED_TTL_SECONDS);
  expect(joined).toMatchObject({ kind: "joined", room: created.code, inviteId: invite.inviteId, title: "Bo is in! Join now" });
  const stillListed = okBody(await bo.api.get("/api/invites"), "Bo's invites").invites;
  expect(stillListed.map((i: { id: string }) => i.id)).not.toContain(invite.inviteId);
  // Accepting again still answers (the code works anyway), but doesn't buzz Ada twice.
  expect((await bo.api.post(`/api/invites/${invite.inviteId}/accept`)).status).toBe(200);
  await push.waitForStrayPushes();
  expect(push.hits("/ada")).toHaveLength(1);
});

test("a second invite from the same friend within 10 minutes is listed but not pushed, and the lobby says so", async ({ baseURL, push }) => {
  const [ada, bo] = await createPlayers(baseURL!, "Ada", "Bo");
  await befriend(ada, bo);
  await subscribe(bo, push, "/bo");
  const first = okBody(await ada.api.post("/api/rooms", { invite: [bo.id] }), "first room");
  await push.nextPush("/bo", 0);
  expect(inviteOf(await seatView(baseURL!, ada, first.code), "Bo")?.notified).toBe(true);

  const second = okBody(await ada.api.post("/api/rooms", { invite: [bo.id] }), "second room");
  expect(second.invited).toEqual([bo.id]);
  const listed = okBody(await bo.api.get("/api/invites"), "Bo's invites").invites;
  expect(listed.map((i: { room: string }) => i.room)).toContain(second.code);
  await push.waitForStrayPushes();
  expect(push.hits("/bo")).toHaveLength(1);
  expect(inviteOf(await seatView(baseURL!, ada, second.code), "Bo")?.notified).toBe(false);
});

test("inviting from a seat: only a seated friend, a 410 drops the subscription, duplicates skipped, declines shown", async ({ baseURL, push }) => {
  const [ada, bo, cy, dee] = await createPlayers(baseURL!, "Ada", "Bo", "Cy", "Dee");
  await befriend(ada, bo, cy);
  await subscribe(cy, push, GONE_PATH);
  const { code } = okBody(await ada.api.post("/api/rooms"), "create a room");
  const host = await joinRoom(baseURL!, code, { name: "Ada", token: ada.token });
  expect(host.view().hostId).toBe(host.view().me);

  expect((await dee.api.post(`/api/rooms/${code}/invites`, { friends: [bo.id] })).status).toBe(400);
  expect((await cy.api.post(`/api/rooms/${code}/invites`, { friends: [ada.id] })).status).toBe(400);
  expect((await ada.api.post(`/api/rooms/BBBB/invites`, { friends: [cy.id] })).status).toBe(404);

  // Cy's push service says the subscription is gone: the invite still goes through.
  expect(okBody(await ada.api.post(`/api/rooms/${code}/invites`, { friends: [cy.id] }), "invite Cy").invited).toEqual([cy.id]);
  await push.nextPush(GONE_PATH, 0);
  // Marked when the push is sent; the push service failing afterwards doesn't change it (best effort).
  const cyInvite = await host.waitForView((view) => inviteOf(view, "Cy"), "Cy's invite in the lobby");
  expect(inviteOf(cyInvite, "Cy")?.notified).toBe(true);
  const cyInvites = okBody(await cy.api.get("/api/invites"), "Cy's invites").invites;
  expect(cyInvites).toHaveLength(1);
  expect(cyInvites[0].room).toBe(code);
  expect(okBody(await ada.api.post(`/api/rooms/${code}/invites`, { friends: [cy.id] }), "invite Cy again").invited).toEqual([]);

  expect((await cy.api.post(`/api/invites/${cyInvites[0].id}/decline`)).status).toBe(200);
  await host.waitForView((view) => inviteOf(view, "Cy")?.status === "declined", "the lobby shows the decline");
  expect(okBody(await cy.api.get("/api/invites"), "Cy's invites").invites).toEqual([]);

  // Re-inviting Cy is recorded; Ada's push to Cy is capped for 10 minutes anyway.
  expect(okBody(await ada.api.post(`/api/rooms/${code}/invites`, { friends: [cy.id] }), "re-invite Cy").invited).toHaveLength(1);
  const reinvited = await host.waitForView((view) => inviteOf(view, "Cy")?.status === "open", "Cy invited again");
  expect(inviteOf(reinvited, "Cy")?.notified).toBe(false);
  host.close();

  // Not capped, Dee invites Cy (410'd) and Bo, who unsubscribed: neither subscription is used.
  const boSubscription = await subscribe(bo, push, "/bo");
  expect((await bo.api.delete("/api/push", { endpoint: boSubscription.endpoint })).status).toBe(200);
  await befriend(dee, bo, cy);
  const deeRoom = okBody(await dee.api.post("/api/rooms", { invite: [bo.id, cy.id] }), "Dee invites Bo and Cy");
  expect(deeRoom.invited).toHaveLength(2);
  await push.waitForStrayPushes();
  expect(push.hits(GONE_PATH)).toHaveLength(1);
  expect(push.hits("/bo")).toHaveLength(0);
  const deeView = await seatView(baseURL!, dee, deeRoom.code);
  expect(inviteOf(deeView, "Bo")?.notified).toBe(false);
  expect(inviteOf(deeView, "Cy")?.notified).toBe(false);
});
