// Rate limits (apps/server/src/platform/rate-limits.ts): per account, never shared by players on one IP; per IP only for new
// accounts. Requests carry an explicit client IP, as Cloudflare's edge sets it; fresh ones per test, so other tests
// can't have spent their budgets.
import { AVATAR, apiClient, newClientIp, newToken, okBody, type ApiClient } from "../support/api";
import { expect, test } from "../support/fixtures";
import { readBudgets } from "../support/limits";
import { openRoom } from "../support/room-bot";

const BUDGETS = readBudgets();
/** The Room's own limit on each socket: messages per 10 s. */
const SOCKET_MESSAGE_BUDGET = 30;

test("two players behind one IP (carrier NAT) each have a budget of their own, per action", async ({ baseURL }) => {
  const sharedIp = newClientIp();
  const [ann, bob] = [newToken(), newToken()].map((token) => apiClient(baseURL!, { token, ip: sharedIp }));
  for (const player of [ann, bob]) expect(okBody(await player.get("/api/me"), "a player on the shared IP")).not.toBeNull();

  // Friend requests (a bad code is a 400, and still counts).
  await expectFirst429After(ann, BUDGETS.WRITE_LIMITER, "/api/friends", { code: "x" }, 400);
  expect((await bob.post("/api/friends", { code: "x" })).status).toBe(400);

  // Another action of Ann's has its own count: answering an invite (one she doesn't have is a 404, and still counts).
  const noSuchInvite = "/api/invites/0123456789abcdef0123/decline";
  await expectFirst429After(ann, BUDGETS.PLAY_LIMITER, noSuchInvite, {}, 404);
  expect((await bob.post(noSuchInvite, {})).status).toBe(404);
});

/**
 * Sends until the first 429: never before `budget` requests (each answering `okStatus`), and within two budgets,
 * since the limiter counts in windows aligned to the wall clock's minutes and a run crossing one gets a fresh budget.
 */
async function expectFirst429After(player: ApiClient, budget: number, path: string, body: object, okStatus: number) {
  const statuses: number[] = [];
  while (statuses.length <= 2 * budget && statuses.at(-1) !== 429) statuses.push((await player.post(path, body)).status);
  expect(statuses.at(-1), `${path}: ${statuses.join(",")}`).toBe(429);
  expect(statuses.length).toBeGreaterThan(budget);
  expect(new Set(statuses.slice(0, -1))).toEqual(new Set([okStatus]));
}

test("new accounts per IP: capped, then guests without a player", async ({ baseURL }) => {
  const ip = newClientIp();
  const newDevice = () => apiClient(baseURL!, { token: newToken(), ip });
  let made = 0;
  let capped: ApiClient | null = null;
  while (!capped && made <= 2 * BUDGETS.IP_LIMITER) {
    const device = newDevice();
    if (okBody(await device.get("/api/me"), "GET /api/me for a new token")) made++;
    else capped = device;
  }
  // At least the cap (a run crossing into the next minute gets one more window), never past two windows.
  expect(capped, `made ${made} players without a cap`).not.toBeNull();
  expect(made).toBeGreaterThanOrEqual(BUDGETS.IP_LIMITER);
  expect(made).toBeLessThanOrEqual(2 * BUDGETS.IP_LIMITER);

  expect((await capped!.get("/api/me")).body).toBeNull();
  expect(okBody(await capped!.get("/api/leaderboard"), "leaderboard").streaks).toEqual(expect.any(Array));
  expect((await newDevice().post("/api/me", { name: "Spam", avatar: AVATAR })).status).toBe(429);
  const elsewhere = apiClient(baseURL!, { token: newToken(), ip: newClientIp() });
  expect(okBody(await elsewhere.get("/api/me"), "a player from another IP")).not.toBeNull();
});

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
