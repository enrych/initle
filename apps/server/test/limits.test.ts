import { CONFIG, SOCKET_ROLE_PARAM, type ServerMessage, SocketRole } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { getServerByName } from "partyserver";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { allowed, BUDGETS, type IpAction, type LimiterBinding, LIMITS, TOO_FAST } from "../src/platform/rate-limits";
import { count, makePlayer, newToken } from "./helpers";

let n = 0;
/** A fresh client IP per call, so tests never share a budget by accident. */
const freshIp = () => `10.20.${++n >> 8}.${n & 255}`;

async function call(path: string, init: { method?: string; token?: string; ip: string; body?: unknown; env?: Env }) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": init.ip };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://initle.test${path}`, { method: init.method ?? "POST", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    init.env ?? env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

/** How many calls `key` gets on `binding` before it says no (up to `max`). */
async function spend(binding: LimiterBinding, key: string, max: number) {
  let ok = 0;
  for (let i = 0; i < max; i++) if ((await env[binding].limit({ key })).success) ok++;
  return ok;
}

const IP_ACTIONS: string[] = ["account", "feedback-ip", "room-lookup", "player-lookup", "entity-lookup", "stuck-hint", "result-image"] satisfies IpAction[];

// retry: the limiter counts in fixed windows, so a test that crosses into the next one sees a fresh budget (fresh keys per try).
describe("the limits table", { retry: 1 }, () => {
  it("names a real binding for every action, and IP keys only for new accounts, feedback, room, player and name lookups, and result images (fetched by link previews, with no player)", () => {
    for (const [action, l] of Object.entries(LIMITS)) {
      expect(env[l.binding], action).toBeDefined();
      expect(l.key === "ip", action).toBe(IP_ACTIONS.includes(action));
    }
  });

  it("states each binding's budget as wrangler.jsonc sets it", async () => {
    for (const [binding, { limit }] of Object.entries(BUDGETS) as [LimiterBinding, { limit: number }][]) {
      expect(await spend(binding, `test:${binding}:${crypto.randomUUID()}`, limit + 5), binding).toBe(limit);
    }
  });

  it("counts each action and each key separately", async () => {
    const a = { account: crypto.randomUUID() };
    for (let i = 0; i < BUDGETS.WRITE_LIMITER.limit; i++) await allowed(env, "friend", a);
    expect(await allowed(env, "friend", a)).toBe(false);
    expect(await allowed(env, "room", a)).toBe(true); // another action, same binding
    expect(await allowed(env, "friend", { account: crypto.randomUUID() })).toBe(true); // another account
  });
});

describe("the limit middleware", { retry: 1 }, () => {
  it("gives two players on one IP a budget each", async () => {
    const ip = freshIp();
    const [a, b] = [await makePlayer("Ann"), await makePlayer("Bob")];
    const budget = BUDGETS.WRITE_LIMITER.limit;
    // Ann spends her friend budget (bad codes: a 400 still counts).
    for (let i = 0; i < budget; i++) expect((await call("/api/friends", { token: a.token, ip, body: { code: "x" } })).status).toBe(400);
    const over = await call("/api/friends", { token: a.token, ip, body: { code: "x" } });
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "Too many requests. Take a breath and try again in a minute." });
    // Bob, same IP, still has all of his.
    expect((await call("/api/friends", { token: b.token, ip, body: { code: "x" } })).status).toBe(400);
  });

  it("limits a request without an account per IP, on the NAT-sized budget", async () => {
    const ip = freshIp();
    // No account: room creations from one IP get the IP backstop's budget, far above a person's 20.
    let ok = 0;
    for (let i = 0; i < BUDGETS.IP_LIMITER.limit + 5; i++) if (await allowed(env, "room", { ip })) ok++;
    expect(ok).toBe(BUDGETS.IP_LIMITER.limit);
  });

  it("counts an IPv6 /64 as one IP: a script changing its address inside its own /64 gets one budget", async () => {
    const subnet = `2001:db8:${(++n).toString(16)}:1`;
    const addressIn = (network: string, host: number) => `${network}::${host.toString(16)}`;
    let made = 0;
    for (let host = 1; host <= BUDGETS.IP_LIMITER.limit + 5; host++) {
      const res = await call("/api/me", { method: "GET", token: newToken(), ip: addressIn(subnet, host) });
      if ((await res.json()) !== null) made++;
    }
    expect(made).toBe(BUDGETS.IP_LIMITER.limit);
    // The same /64 written out in full is still that /64; the next customer's /64 has a budget of its own.
    expect(await allowed(env, "account", { ip: `${subnet.replace("2001:db8", "2001:0DB8")}:0:0:0:ffff` })).toBe(false);
    expect(await allowed(env, "account", { ip: addressIn(subnet.replace(/:1$/, ":2"), 1) })).toBe(true);
  });

  it("still counts each IPv4 address on its own", async () => {
    const ip = freshIp();
    const neighbour = freshIp();
    for (let i = 0; i < BUDGETS.FEEDBACK_IP_LIMITER.limit; i++) expect(await allowed(env, "feedback-ip", { ip })).toBe(true);
    expect(await allowed(env, "feedback-ip", { ip })).toBe(false);
    expect(await allowed(env, "feedback-ip", { ip: neighbour })).toBe(true);
  });

  /** Spend `ip`'s new-account budget down to `left`. */
  const leave = async (ip: string, left: number) => {
    for (let i = 0; i < BUDGETS.IP_LIMITER.limit - left; i++) await allowed(env, "account", { ip });
  };
  /** How many new players `ip` can still make (spends them). */
  const remaining = async (ip: string) => {
    let n = 0;
    while (n < 10 && (await (await call("/api/me", { method: "GET", token: newToken(), ip })).json()) !== null) n++;
    return n;
  };

  it("asks the new-account backstop once per request", async () => {
    const ip = freshIp();
    await leave(ip, 3);
    // A room made with a new token: the limiter makes the player, and nothing after it asks again.
    expect((await call("/api/rooms", { token: newToken(), ip, body: {} })).status).toBe(200);
    // POST /api/me with a new token: made once, by the handler, after the name checks out.
    expect((await call("/api/me", { token: newToken(), ip, body: { name: "Dee" } })).status).toBe(200);
    expect(await remaining(ip)).toBe(1);
  });

  it("makes no player for a rejected name", async () => {
    const ip = freshIp();
    await leave(ip, 2);
    const players = await count("players");
    expect((await call("/api/me", { token: newToken(), ip, body: { name: "   " } })).status).toBe(400);
    expect(await count("players")).toBe(players);
    expect(await remaining(ip)).toBe(2);
  });

  it("over the cap, a request still asks the backstop once", async () => {
    const ip = freshIp();
    await leave(ip, 0);
    // Count the IP binding's uses: one backstop ask (refused), then the room limit, per IP for want of an account.
    let uses = 0;
    const IP_LIMITER = { limit: (o: RateLimitOptions) => (uses++, env.IP_LIMITER.limit(o)) };
    const counted = new Proxy(env, { get: (t, k) => (k === "IP_LIMITER" ? IP_LIMITER : Reflect.get(t, k)) });
    expect((await call("/api/rooms", { token: newToken(), ip, body: {}, env: counted })).status).toBe(200);
    expect(uses).toBe(2);
  });

  it("caps new accounts per IP, and only them", async () => {
    const ip = freshIp();
    let made = 0;
    for (let i = 0; i <= BUDGETS.IP_LIMITER.limit; i++) {
      const res = await call("/api/me", { method: "GET", token: newToken(), ip });
      if ((await res.json()) !== null) made++;
    }
    expect(made).toBe(BUDGETS.IP_LIMITER.limit);
    // An existing player on that IP plays on, on their own budget.
    const p = await makePlayer("Cat");
    expect((await call("/api/friends", { token: p.token, ip, body: { code: "x" } })).status).toBe(400);
  });
});

// A room's code and a friend code are all it takes to read a room or a player, so a script could walk either space (#207).
describe("the per-IP limits on what needs no account", { retry: 1 }, () => {
  /** A stuck socket's connects in its first minute: one, then partysocket's retries 3 s apart growing 1.3x to 10 s. */
  const CONNECTS_A_MINUTE_WHEN_STUCK = 9;
  const TOO_FAST_RESPONSE = { status: 429, body: { error: TOO_FAST } };

  let rooms = 0;
  /** A new room, as POST /api/rooms makes one. */
  async function newRoom(): Promise<string> {
    const code = `BCD${"BCDFGHJKLMNPQRSTVWXZ"[rooms++]}`;
    expect(await (await getServerByName(env.Room, code)).create(code)).toBe(true);
    return code;
  }

  /** A socket's connect to room `code` as Cloudflare passes it on: the upgrade's response. */
  async function connect(code: string, ip: string, role: SocketRole) {
    const ctx = createExecutionContext();
    const url = `https://initle.test/parties/room/${code}${role === SocketRole.STAGE ? `?${SOCKET_ROLE_PARAM}=${role}` : ""}`;
    const res = await worker.fetch(new Request(url, { headers: { upgrade: "websocket", "cf-connecting-ip": ip } }), env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  /** Connects, reads what the Room sends first (the stage screen's view; nothing for a player before joining), and hangs up. */
  async function connectAndClose(code: string, ip: string, role: SocketRole): Promise<{ status: number; first: ServerMessage | null }> {
    const res = await connect(code, ip, role);
    const socket = res.webSocket;
    if (!socket) return { status: res.status, first: null };
    const first = new Promise<ServerMessage | null>((resolve) => {
      socket.addEventListener("message", (e) => resolve(JSON.parse(e.data as string)));
      if (role === SocketRole.PLAYER) resolve(null);
    });
    socket.accept();
    const message = await first;
    socket.close();
    return { status: res.status, first: message };
  }

  const refusal = async (res: Response) => ({ status: res.status, body: await res.json() });

  it("a TV's stage screen connects, and again every time its connection drops", async () => {
    const [code, ip] = [await newRoom(), freshIp()];
    for (let attempt = 0; attempt < CONNECTS_A_MINUTE_WHEN_STUCK; attempt++) {
      const { status, first } = await connectAndClose(code, ip, SocketRole.STAGE);
      expect(status, `connect ${attempt + 1}`).toBe(101);
      expect(first).toMatchObject({ type: "view", view: { code, me: null, phase: "lobby" } });
    }
  });

  /** What a phone asks getting into a room: Home's check of its recent room, the join form's, the room page's. */
  const STATUS_CHECKS_PER_JOIN = 3;
  const checkRoom = (code: string, from: string) => call(`/api/rooms/${code}`, { method: "GET", ip: from });
  /** An invite of no one: a room's code answers it, a code that is no room's is a 404. */
  const inviteNoOne = (code: string, from: string) => call(`/api/rooms/${code}/invites`, { token: newToken(), ip: from, body: { friends: [] } });

  it("a full room's phones and a TV on one home IP all get in, even with every one of them stuck reconnecting", async () => {
    const [code, ip] = [await newRoom(), freshIp()];
    const statuses: number[] = [];
    for (let phone = 0; phone < CONFIG.MAX_PLAYERS; phone++) {
      for (let check = 0; check < STATUS_CHECKS_PER_JOIN; check++) expect(await (await checkRoom(code, ip)).json()).toEqual({ exists: true, phase: "lobby", full: false });
    }
    for (let attempt = 0; attempt < CONNECTS_A_MINUTE_WHEN_STUCK; attempt++) {
      for (let phone = 0; phone < CONFIG.MAX_PLAYERS; phone++) statuses.push((await connectAndClose(code, ip, SocketRole.PLAYER)).status);
      statuses.push((await connectAndClose(code, ip, SocketRole.STAGE)).status);
    }
    expect(new Set(statuses)).toEqual(new Set([101]));
    expect(statuses).toHaveLength((CONFIG.MAX_PLAYERS + 1) * CONNECTS_A_MINUTE_WHEN_STUCK);
  });

  it("counts every way of asking whether a code is a room on one budget per IP: the status check, an invite and both kinds of socket", async () => {
    const [code, ip] = [await newRoom(), freshIp()];
    const waysToAsk = 4;
    for (let i = 0; i < BUDGETS.IP_LIMITER.limit - waysToAsk; i++) await allowed(env, "room-lookup", { ip });
    expect((await checkRoom(code, ip)).status).toBe(200);
    expect((await inviteNoOne(code, ip)).status).toBe(200);
    expect((await connectAndClose(code, ip, SocketRole.PLAYER)).status).toBe(101);
    expect((await connectAndClose(code, ip, SocketRole.STAGE)).status).toBe(101);

    // Over budget: refused before any Room is reached, whether or not the code is a room's.
    for (const asked of [code, "ZZZZ"]) {
      expect(await refusal(await checkRoom(asked, ip)), `status of ${asked}`).toEqual(TOO_FAST_RESPONSE);
      expect(await refusal(await inviteNoOne(asked, ip)), `invites to ${asked}`).toEqual(TOO_FAST_RESPONSE);
      expect(await refusal(await connect(asked, ip, SocketRole.PLAYER)), `player socket to ${asked}`).toEqual(TOO_FAST_RESPONSE);
      expect(await refusal(await connect(asked, ip, SocketRole.STAGE)), `stage socket to ${asked}`).toEqual(TOO_FAST_RESPONSE);
    }
    expect((await checkRoom(code, freshIp())).status).toBe(200);
    expect((await connectAndClose(code, freshIp(), SocketRole.STAGE)).status).toBe(101);
  });

  it("answers plain HTTP to a room's socket path 404, without waking a Room for the name", async () => {
    let roomsReached = 0;
    const Room = new Proxy(env.Room, {
      get(namespace, key) {
        if (key === "get") return (...args: Parameters<typeof namespace.get>) => (roomsReached++, namespace.get(...args));
        const value: unknown = Reflect.get(namespace, key);
        return typeof value === "function" ? value.bind(namespace) : value;
      },
    });
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request("https://initle.test/parties/room/NQQQ", { headers: { "cf-connecting-ip": freshIp() } }), { ...env, Room }, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    expect(roomsReached).toBe(0);
  });

  it("refuses an IP's player lookups past the NAT-sized budget, found or not; other IPs still look players up", async () => {
    const ip = freshIp();
    const { player } = await makePlayer("Ada");
    const lookUp = (code: string, from: string) => call(`/api/players/${code}`, { method: "GET", ip: from });
    expect((await lookUp(player.friend_code, ip)).status).toBe(200);
    expect((await lookUp("ZZZZZZ", ip)).status).toBe(404);
    for (let i = 2; i < BUDGETS.IP_LIMITER.limit; i++) await allowed(env, "player-lookup", { ip });

    expect(await refusal(await lookUp(player.friend_code, ip))).toEqual(TOO_FAST_RESPONSE);
    expect(await refusal(await lookUp("ZZZZZZ", ip))).toEqual(TOO_FAST_RESPONSE);
    expect((await lookUp(player.friend_code, freshIp())).status).toBe(200);
  });
});
