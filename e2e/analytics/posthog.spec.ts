// Analytics: every visitor gets a player with a private UUIDv7 account id on their first token-bearing request, and
// the Worker sends PostHog events server-side keyed by that account id: game_opened every time the app calls GET /api/me
// (once per open), with only the common properties and no de-duplication, and what became of the card asking to turn
// reminders on (POST /api/reminder-card). Nothing else sends events: not profile, friends or room actions. Runs on the
// analytics Worker, one test at a time.
import { FRIEND_CODE_RE, PLATFORM_HEADER, Platform, ROUND_COUNT, ReminderCardEvent } from "@initle/core";
import { newToken, okBody, UUID_V7_RE, apiClient, type ApiClient } from "../support/api";
import { queryDatabase } from "../support/database";
import { IPHONE_SAFARI_UA } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { joinRoom } from "../support/room-bot";
import { BAD_REQUEST_EVENT, COMMON_PROPERTIES, GAME_OPENED, REMINDER_CARD_ANSWERED, REMINDER_CARD_SHOWN, type CapturedEvent, type PostHogStub } from "../support/stubs/posthog";

/** Devices the test players use: a real User-Agent, and the $os/$browser/$device_type the server must read from it. */
const DEVICES = {
  iphoneSafari: { userAgent: IPHONE_SAFARI_UA, expected: { $os: "iOS", $browser: "Safari", $device_type: "Mobile" } },
  androidChrome: {
    userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    expected: { $os: "Android", $browser: "Chrome", $device_type: "Mobile" },
  },
  macChrome: {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    expected: { $os: "macOS", $browser: "Chrome", $device_type: "Desktop" },
  },
  windowsEdge: {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    expected: { $os: "Windows", $browser: "Edge", $device_type: "Desktop" },
  },
} as const;
type DeviceName = keyof typeof DEVICES;

type TestPlayer = {
  name: string;
  token: string;
  device: DeviceName;
  installedApp: boolean;
  api: ApiClient;
  /** The same device without its token. */
  anonymous: ApiClient;
  friendCode: string | null;
  accountId: string | null;
};

/** Every response body and room message the tests received: no account id may ever reach a browser. */
const seen: string[] = [];

function newPlayer(baseURL: string, name: string, device: DeviceName, { installedApp = false } = {}): TestPlayer {
  const token = newToken();
  const headers = { [PLATFORM_HEADER]: installedApp ? Platform.INSTALLED_APP : Platform.WEB, "user-agent": DEVICES[device].userAgent };
  return { name, token, device, installedApp, api: apiClient(baseURL, { token, headers }), anonymous: apiClient(baseURL, { headers }), friendCode: null, accountId: null };
}

async function call(client: ApiClient, method: "get" | "post", path: string, body?: object) {
  const res = method === "get" ? await client.get(path) : await client.post(path, body ?? {});
  seen.push(res.text);
  return okBody(res, `${method.toUpperCase()} ${path}`);
}

const eventsOf = (posthog: PostHogStub, accountId: string) => posthog.events.filter((event) => event.properties.distinct_id === accountId);

/** Open the app as `player` (GET /api/me) and learn their account id from the one event it sends. */
async function openApp(posthog: PostHogStub, player: TestPlayer) {
  const before = posthog.events.length;
  player.friendCode = (await call(player.api, "get", "/api/me")).id;
  await expect.poll(() => posthog.events.length, { message: `the game_opened of ${player.name}` }).toBeGreaterThan(before);
  await posthog.waitForStrayEvents();
  const sent = posthog.events.slice(before);
  expect(sent.map((event) => event.event)).toEqual([GAME_OPENED]);
  const accountId = sent[0].properties.distinct_id!;
  if (player.accountId) expect(accountId).toBe(player.accountId);
  expect(accountId).toMatch(UUID_V7_RE);
  expect(accountId).not.toBe(player.friendCode);
  player.accountId = accountId;
}

async function expectNoEventsSince(posthog: PostHogStub, before: number, what: string) {
  await posthog.waitForStrayEvents();
  expect(posthog.events.slice(before), what).toEqual([]);
}

/** Every event of `player`: a game_opened with the common properties, person profiles off, no IP or geo; never
 * a name, token or the User-Agent. */
function expectOnlyGameOpened(posthog: PostHogStub, player: TestPlayer, opens: number) {
  const events = eventsOf(posthog, player.accountId!);
  expect(events).toHaveLength(opens);
  for (const event of events) expectCommonProperties(event, player);
  expect(posthog.events.map((event) => event.event)).not.toContain(BAD_REQUEST_EVENT);
}

function expectCommonProperties(event: CapturedEvent, player: TestPlayer) {
  expect(event.event).toBe(GAME_OPENED);
  expect(event.properties).toMatchObject({ is_signed_in: false, is_installed_app: player.installedApp, $ip: null, $geoip_disable: true, ...DEVICES[player.device].expected });
  expect(Object.keys(event.properties).sort()).toEqual(COMMON_PROPERTIES);
  expect(event.timestamp).toEqual(expect.any(String));
  const raw = JSON.stringify(event);
  for (const secret of [player.token, player.name, "Mozilla"]) expect(raw).not.toContain(secret);
}

/** None of the players' account ids, and no account id field, in anything the tests received. */
function expectAccountIdsPrivate(players: TestPlayer[]) {
  for (const player of players) expect(seen.filter((text) => text.includes(player.accountId!)), `${player.name}'s account id`).toEqual([]);
  expect(seen.filter((text) => /"account_?id"/i.test(text))).toEqual([]);
}

const countPlayers = async () => Number((await queryDatabase("analytics", "SELECT COUNT(*) AS n FROM players"))[0].n);

test("without a token nothing is sent and no player is made", async ({ baseURL, posthog }) => {
  const guest = newPlayer(baseURL!, "Guest", "iphoneSafari");
  const before = posthog.events.length;
  expect((await guest.anonymous.get("/api/me")).status).toBe(401);
  await call(guest.anonymous, "get", "/api/leaderboard");
  await call(guest.anonymous, "post", "/api/rooms");
  await expectNoEventsSince(posthog, before, "events sent without a token");
});

test("a visitor whose first request isn't an open: no event; each open is one game_opened", async ({ baseURL, posthog }) => {
  const guest = newPlayer(baseURL!, "Guest", "iphoneSafari");
  const before = posthog.events.length;
  await call(guest.api, "get", "/api/friends");
  await expectNoEventsSince(posthog, before, "a request that made the player sent events");
  for (let open = 0; open < 3; open++) await openApp(posthog, guest);
  expect(guest.friendCode).toMatch(FRIEND_CODE_RE);
  expectOnlyGameOpened(posthog, guest, 3);
  expectAccountIdsPrivate([guest]);
});

test("in the installed app: the profile, friends and the account send nothing; an open sends one game_opened", async ({ baseURL, posthog }) => {
  const ada = newPlayer(baseURL!, "Ada", "androidChrome", { installedApp: true });
  ada.friendCode = (await call(ada.api, "post", "/api/me", { name: ada.name })).id;
  const before = posthog.events.length;
  await call(ada.api, "get", "/api/friends");
  await call(ada.api, "get", "/api/leaderboard");
  await call(ada.api, "get", "/api/account");
  await expectNoEventsSince(posthog, before, "a POST /api/me, friends, leaderboard or account request sent events");
  await openApp(posthog, ada);
  expectOnlyGameOpened(posthog, ada, 1);
  expect(eventsOf(posthog, ada.friendCode!)).toEqual([]);
  expectAccountIdsPrivate([ada]);
});

test("rooms send nothing: joining, a reconnect, the host's settings; and a token without a player sits as a guest", async ({ baseURL, posthog }) => {
  const [bo, cy] = [newPlayer(baseURL!, "Bo", "macChrome"), newPlayer(baseURL!, "Cy", "windowsEdge")];
  await openApp(posthog, bo);
  await openApp(posthog, cy);
  const { code } = await call(bo.anonymous, "post", "/api/rooms");
  const before = posthog.events.length;
  const seat = async (player: TestPlayer) => {
    const bot = await joinRoom(baseURL!, code, { name: player.name, token: player.token });
    seen.push(...bot.received);
    return bot;
  };
  const boSeat = await seat(bo);
  (await seat(cy)).close();
  const cySeat = await seat(cy);

  // Rooms never create players: a token without one (over the new-player limit, in maintenance, or its GET /api/me
  // too slow) sits as a guest, with no player row and no friend code.
  const playersBefore = await countPlayers();
  const eve = await seat(newPlayer(baseURL!, "Eve", "macChrome"));
  expect(eve.view().players.find((player) => player.id === eve.view().me)).toMatchObject({ name: "Eve", friendId: null });
  expect(await countPlayers()).toBe(playersBefore);
  eve.close();

  boSeat.send({ type: "settings", roundCount: ROUND_COUNT.MIN });
  await cySeat.waitForView((view) => view.settings.roundCount === ROUND_COUNT.MIN, "the host's settings");
  await expectNoEventsSince(posthog, before, "room actions sent events");
  seen.push(...boSeat.received, ...cySeat.received);
  for (const bot of [boSeat, cySeat]) bot.close();
  expectOnlyGameOpened(posthog, bo, 1);
  expectOnlyGameOpened(posthog, cy, 1);
  expectAccountIdsPrivate([bo, cy]);
});

test("account ids are private and unique: never in a response or room message, one UUIDv7 per player in the database", async ({ baseURL, posthog }) => {
  const players = [newPlayer(baseURL!, "Di", "iphoneSafari"), newPlayer(baseURL!, "Ed", "windowsEdge")];
  for (const player of players) await openApp(posthog, player);
  const accountIds = players.map((player) => player.accountId!);
  expect(new Set(accountIds).size).toBe(accountIds.length);
  expectAccountIdsPrivate(players);

  const rows = (await queryDatabase("analytics", "SELECT friend_code AS id, account_id FROM players")) as { id: string; account_id: string | null }[];
  for (const row of rows) expect(row.account_id ?? "", `player ${row.id}`).toMatch(UUID_V7_RE);
  expect(new Set(rows.map((row) => row.account_id)).size).toBe(rows.length);
  for (const player of players) expect(rows).toContainEqual({ id: player.friendCode, account_id: player.accountId });
});

test("the reminders card: shown and each answer, with the common properties and nothing else; a bad event is refused", async ({ baseURL, posthog }) => {
  const fay = newPlayer(baseURL!, "Fay", "iphoneSafari", { installedApp: true });
  await openApp(posthog, fay);
  const before = posthog.events.length;
  for (const event of Object.values(ReminderCardEvent)) await call(fay.api, "post", "/api/reminder-card", { event });
  expect((await fay.api.post("/api/reminder-card", { event: "maybe" })).status).toBe(400);
  await expect.poll(() => posthog.events.length - before, { message: "the reminders card's events" }).toBe(3);
  await posthog.waitForStrayEvents();

  const sent = posthog.events.slice(before);
  const summary = (event: CapturedEvent) => `${event.event} ${event.properties.answer ?? ""}`.trim();
  expect(sent.map(summary).sort()).toEqual([`${REMINDER_CARD_ANSWERED} ${ReminderCardEvent.NOT_NOW}`, `${REMINDER_CARD_ANSWERED} ${ReminderCardEvent.TURNED_ON}`, REMINDER_CARD_SHOWN].sort());
  for (const event of sent) {
    expect(event.properties).toMatchObject({ distinct_id: fay.accountId, is_signed_in: false, is_installed_app: true, $ip: null, $geoip_disable: true, ...DEVICES.iphoneSafari.expected });
    const ownProperties = event.event === REMINDER_CARD_ANSWERED ? ["answer"] : [];
    expect(Object.keys(event.properties).sort()).toEqual([...COMMON_PROPERTIES, ...ownProperties].sort());
  }
  expectAccountIdsPrivate([fay]);
});
