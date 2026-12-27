// Rate limits (apps/server/src/platform/rate-limits.ts): per account, never shared by players on one IP; per IP only for new
// accounts and for what needs no account (looking up a room or a player). Requests carry an explicit client
// IP, as Cloudflare's edge sets it; fresh ones per test, so other tests can't have spent their budgets.
import { CONFIG, SocketRole } from "@initle/core";
import { AVATAR, apiClient, createPlayer, newClientIp, newIpv6Network, newToken, okBody, type ApiClient } from "../support/api";
import { expect, test } from "../support/fixtures";
import { readBudgets } from "../support/limits";
import { joinRoom, openRoom, openStage, socketConnectStatus } from "../support/room-bot";

const BUDGETS = readBudgets();
/** The Room's own limit on each socket: messages per 10 s. */
const SOCKET_MESSAGE_BUDGET = 30;
/** What any limit answers past its budget, with a 429. */
const TOO_FAST_BODY = { error: "Too many requests. Take a breath and try again in a minute." };

test("two players behind one IP (carrier NAT) each have a budget of their own, per action", async ({ baseURL }) => {
  const sharedIp = newClientIp();
  const [ann, bob] = [newToken(), newToken()].map((token) => apiClient(baseURL!, { token, ip: sharedIp }));
  for (const player of [ann, bob]) expect(okBody(await player.get("/api/me"), "a player on the shared IP")).not.toBeNull();

  // Friend requests (a bad code is a 400, and still counts).
  await expectFirst429After(BUDGETS.WRITE_LIMITER, 400, "Ann's friend requests", async () => (await ann.post("/api/friends", { code: "x" })).status);
  expect((await bob.post("/api/friends", { code: "x" })).status).toBe(400);

  // Another action of Ann's has its own count: answering an invite (one she doesn't have is a 404, and still counts).
  const noSuchInvite = "/api/invites/0123456789abcdef0123/decline";
  await expectFirst429After(BUDGETS.PLAY_LIMITER, 404, "Ann's invite answers", async () => (await ann.post(noSuchInvite, {})).status);
  expect((await bob.post(noSuchInvite, {})).status).toBe(404);
});

/**
 * Sends until the first 429: never before `budget` requests (each answering `okStatus`), and within two budgets,
 * since the limiter counts in windows aligned to the wall clock's minutes and a run crossing one gets a fresh budget.
 */
async function expectFirst429After(budget: number, okStatus: number, what: string, send: () => Promise<number>) {
  const statuses: number[] = [];
  while (statuses.length <= 2 * budget && statuses.at(-1) !== 429) statuses.push(await send());
  expect(statuses.at(-1), `${what}: ${statuses.join(",")}`).toBe(429);
  expect(statuses.length).toBeGreaterThan(budget);
  expect(new Set(statuses.slice(0, -1))).toEqual(new Set([okStatus]));
}

test("new accounts per IP: capped, then guests without a player", async ({ baseURL }) => {
  const ip = newClientIp();
  const newDevice = () => apiClient(baseURL!, { token: newToken(), ip });
  const capped = await expectNewAccountsCapped(newDevice);

  expect((await capped.get("/api/me")).body).toBeNull();
  expect(okBody(await capped.get("/api/leaderboard"), "leaderboard").streaks).toEqual(expect.any(Array));
  expect((await newDevice().post("/api/me", { name: "Spam", avatar: AVATAR })).status).toBe(429);
  const elsewhere = apiClient(baseURL!, { token: newToken(), ip: newClientIp() });
  expect(okBody(await elsewhere.get("/api/me"), "a player from another IP")).not.toBeNull();
});

test("new accounts per IPv6 /64: a script changing its address inside its own /64 is capped as one IP", async ({ baseURL }) => {
  const network = newIpv6Network();
  let host = 0;
  const newDeviceOnNextAddress = () => apiClient(baseURL!, { token: newToken(), ip: `${network}::${(++host).toString(16)}` });
  await expectNewAccountsCapped(newDeviceOnNextAddress);

  const nextCustomer = apiClient(baseURL!, { token: newToken(), ip: `${newIpv6Network()}::1` });
  expect(okBody(await nextCustomer.get("/api/me"), "a player from another /64")).not.toBeNull();
});

/**
 * New devices ask for a player until one is refused, which is returned: at least the budget were made (a run
 * crossing into the next minute gets one more window), never past two windows.
 */
async function expectNewAccountsCapped(newDevice: () => ApiClient): Promise<ApiClient> {
  let made = 0;
  let capped: ApiClient | null = null;
  while (!capped && made <= 2 * BUDGETS.IP_LIMITER) {
    const device = newDevice();
    if (okBody(await device.get("/api/me"), "GET /api/me for a new token")) made++;
    else capped = device;
  }
  expect(capped, `made ${made} players without a cap`).not.toBeNull();
  expect(made).toBeGreaterThanOrEqual(BUDGETS.IP_LIMITER);
  expect(made).toBeLessThanOrEqual(2 * BUDGETS.IP_LIMITER);
  return capped!;
}

test("room sockets: a per-connection message limit, one error, the rest dropped", async ({ baseURL }) => {
  const { code } = okBody(await apiClient(baseURL!, { token: newToken() }).post("/api/rooms"), "create a room");
  const bot = await openRoom(baseURL!, code, "Flooder");
  for (let i = 0; i < SOCKET_MESSAGE_BUDGET + 10; i++) bot.send({ type: "ping", t: i });
  const messages = () => bot.received.map((text) => JSON.parse(text));
  const limitErrors = () => messages().filter((message) => message.type === "error" && message.code === "RATE_LIMITED").length;
  // One socket's messages arrive in order: the error comes after every pong the Room answered.
  await expect.poll(limitErrors, { message: "the rate-limit error" }).toBe(1);
  expect(messages().filter((message) => message.type === "pong")).toHaveLength(SOCKET_MESSAGE_BUDGET);
  bot.close();
});

test("a home's party on one IP: a full room of phones and the TV all connect, and the TV again after its connection drops", async ({ baseURL }) => {
  const homeIp = newClientIp();
  const { code } = okBody(await apiClient(baseURL!, { token: newToken() }).post("/api/rooms"), "create a room");
  const phones = [];
  for (let seat = 1; seat <= CONFIG.MAX_PLAYERS; seat++) phones.push(await joinRoom(baseURL!, code, { name: `Phone ${seat}`, token: newToken(), clientIp: homeIp }));

  const tv = await openStage(baseURL!, code, homeIp);
  await tv.waitForView((view) => view.players.length === CONFIG.MAX_PLAYERS, "the TV shows the full room");
  tv.close();
  phones[0]!.close();
  const tvAgain = await openStage(baseURL!, code, homeIp);
  const shown = await tvAgain.waitForView((view) => view.players.some((player) => !player.connected), "the TV, back, shows who left meanwhile");
  expect(shown.players.map((player) => player.name)).toEqual(phones.map((phone) => phone.name));

  for (const socket of [...phones.slice(1), tvAgain]) socket.close();
});

test("room lookups per IP: one budget for the status check, invites and both kinds of socket, so room codes can't be walked", async ({ baseURL }) => {
  const ip = newClientIp();
  const { code } = okBody(await apiClient(baseURL!, { token: newToken() }).post("/api/rooms"), "create a room");
  const walker = apiClient(baseURL!, { ip });
  const checkStatus = async () => (await walker.get("/api/rooms/ZZZZ")).status;
  await expectFirst429After(BUDGETS.IP_LIMITER, 200, "room status checks", checkStatus);
  // The limiter counts in fixed minutes: before each ask, the budget is spent again in case a new minute has begun.
  const spendBudget = async () => {
    for (let i = 0; i <= BUDGETS.IP_LIMITER && (await checkStatus()) !== 429; i++);
  };
  // Refused before any room is reached, however the IP asks and whether or not the code is a room's.
  for (const asked of [code, "ZZZZ"]) {
    await spendBudget();
    const refused = await walker.get(`/api/rooms/${asked}`);
    expect([refused.status, refused.body], `status of ${asked}`).toEqual([429, TOO_FAST_BODY]);
    await spendBudget();
    const invite = await apiClient(baseURL!, { token: newToken(), ip }).post(`/api/rooms/${asked}/invites`, { friends: [] });
    expect([invite.status, invite.body], `invites to ${asked}`).toEqual([429, TOO_FAST_BODY]);
    for (const role of Object.values(SocketRole)) {
      await spendBudget();
      expect(await socketConnectStatus(baseURL!, asked, role, ip), `${role} socket to ${asked}`).toBe(429);
    }
  }

  const elsewhere = newClientIp();
  expect(okBody(await apiClient(baseURL!, { ip: elsewhere }).get(`/api/rooms/${code}`), "another IP's check")).toEqual({ exists: true, phase: "lobby", full: false });
  const otherTv = await openStage(baseURL!, code, elsewhere);
  await otherTv.waitForView((view) => view.code === code, "another IP's TV shows the room");
  otherTv.close();
});

test("player lookups per IP: capped, so friend codes can't be walked; other IPs still look players up", async ({ baseURL }) => {
  const ada = await createPlayer(baseURL!, "Ada");
  const walker = apiClient(baseURL!, { ip: newClientIp() });
  await expectFirst429After(BUDGETS.IP_LIMITER, 404, "player lookups", async () => (await walker.get("/api/players/ZZZZZZ")).status);
  const refused = await walker.get(`/api/players/${ada.id}`);
  expect([refused.status, refused.body]).toEqual([429, TOO_FAST_BODY]);
  expect((await apiClient(baseURL!, { ip: newClientIp() }).get(`/api/players/${ada.id}`)).status).toBe(200);
});
