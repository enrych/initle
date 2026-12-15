import {
  CONFIG,
  DailyGuessBody,
  SoloGiveUpBody,
  SoloGuessBody,
  SoloNextBody,
  type Item,
  PACKS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  buildBoard,
  cleanText,
  dailyItem,
  dayDate,
  dayNumber,
  evaluateGuess,
  wordTokens,
  type PackSummary,
} from "@initle/core";
import { getServerByName, routePartykitRequest } from "partyserver";
import { getDailyStats, recordDaily } from "./db";
import { linkedProviders, signOut } from "./auth";
import { googleCallback, googleEnabled, googleStart } from "./google";
import { FRIEND_CODE_RE, addFriend, findPlayer, friendsBoard, globalBoard, liveStreak, publicProfile, readToken, removeFriend, tokenPlayerId, trackDailyGuess, upsertPlayer, type Player } from "./social";

import { INVITE_ID_RE, InviteError, answerInvite, inviteTargets, inviteToRoom, listInvites, recordInvites } from "./invites";
import { deleteSubscription, parseSubscription, saveSubscription, validEndpoint } from "./push";

export { Room } from "./room";

const CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const error = (status: number, message: string) => json({ error: message }, status);

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
  return [...bytes].map((b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join("");
}

/** Spend one from `key`'s budget. Fails open if the binding errors. */
async function over(limiter: RateLimit, key: string): Promise<boolean> {
  try {
    return !(await limiter.limit({ key })).success;
  } catch {
    return false;
  }
}

const tooMany = () => error(429, "Too many requests. Take a breath and try again in a minute.");

/** Rate limit a known player by id (Workers Rate Limiting binding). */
async function limited(limiter: RateLimit, playerId: string, scope: string): Promise<Response | null> {
  return (await over(limiter, `${scope}:${playerId}`)) ? tooMany() : null;
}

/**
 * Rate limit a request. A registered player (by `x-initle-token`) gets their own budget wherever they connect from, so
 * players behind one IP (mobile CGNAT, campus Wi-Fi) don't starve each other. Anyone else gets the same budget per device
 * token (or per IP without one), and also spends from a roomier cap shared by their IP, so made-up tokens buy nothing past it.
 */
async function limitedReq(env: Env, kind: "create" | "guess", req: Request, scope: string): Promise<Response | null> {
  const [own, perIp] = kind === "create" ? [env.CREATE_LIMITER, env.CREATE_IP_LIMITER] : [env.GUESS_LIMITER, env.GUESS_IP_LIMITER];
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const token = readToken(req);
  // An uncached token pays a per-IP lookup budget before D1 is asked (a registered player: about once an hour per isolate).
  // It's separate from the guest cap below, so guests filling that cap never lock registered players out.
  const t = token ? await tokenPlayerId(env.DB, token, () => over(env.LOOKUP_IP_LIMITER, `lookup:${ip}`)) : null;
  if (t === "blocked") return tooMany();
  if (t?.id) return limited(own, t.id, scope);
  const blocked = (await over(own, `${scope}:${t ? `t:${t.hash}` : `ip:${ip}`}`)) || (await over(perIp, `${scope}:${ip}`));
  return blocked ? tooMany() : null;
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// ---------- Rooms ----------

/**
 * A plain room needs nothing. With `{ invite: [friend codes] }` ("Start room" on the friends list) it needs a
 * player: they own the room (host even if a friend joins first) and their friends are invited at once.
 */
async function createRoom(env: Env, req: Request, ctx: ExecutionContext): Promise<Response> {
  const body = (await readJson(req)) as { invite?: unknown } | null;
  let owner: { me: Player; targets: Awaited<ReturnType<typeof inviteTargets>> } | null = null;
  if (body?.invite !== undefined) {
    const me = await requirePlayer(env, req);
    if (me instanceof Response) return me;
    const blocked = await limited(env.CREATE_LIMITER, me.id, "invite");
    if (blocked) return blocked;
    owner = { me, targets: await inviteTargets(env, me, body.invite) };
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    const stub = await getServerByName(env.Room, code);
    if (!(await stub.create(code, owner?.me.id, owner?.targets))) continue;
    if (!owner) return json({ code });
    // A fresh room takes every invite (at most 9, deduplicated).
    await recordInvites(env, ctx, owner.me, code, owner.targets);
    return json({ code, invited: owner.targets.map((t) => t.friendId) });
  }
  return error(503, "Couldn't find a free room code. Try again.");
}

async function roomStatus(env: Env, code: string): Promise<Response> {
  if (!CODE_RE.test(code)) return json({ exists: false });
  const stub = await getServerByName(env.Room, code);
  return json(await stub.status());
}

// ---------- Packs ----------

function builtInSummaries(): PackSummary[] {
  return Object.values(PACKS).map((p) => ({ id: p.id, name: p.name, label: p.label, region: p.region, description: p.description, count: p.items.length }));
}

// ---------- Daily ----------

function today(): number {
  return dayNumber(Date.now());
}

function dailyMeta(day: number) {
  const item = dailyItem(day);
  return { item, packName: PACKS[item.pack]?.name ?? item.pack };
}

function getDaily(url: URL): Response {
  const requested = Number(url.searchParams.get("day") ?? today());
  const day = Number.isInteger(requested) && requested >= 1 && requested <= today() ? requested : today();
  const { item, packName } = dailyMeta(day);
  return json({
    day,
    date: dayDate(day),
    today: today(),
    pack: packName,
    stages: CONFIG.STAGES,
    wordCount: wordTokens(item.text).length,
    board: buildBoard(item.text, 0, new Set(), false),
  });
}

async function dailyGuess(env: Env, req: Request, ctx: ExecutionContext): Promise<Response> {
  const parsed = DailyGuessBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad guess.");
  const { day, guess, stage } = parsed.data;
  if (day > today()) return error(400, "That puzzle isn't out yet.");
  const { item } = dailyMeta(day);
  const total = wordTokens(item.text).length;
  const locked = [...new Set(parsed.data.locked.filter((i) => i < total))];
  const result = evaluateGuess(item.text, item.aliases, cleanText(guess), locked);
  const nowLocked = [...locked, ...result.newlyLocked];

  // Leaderboards: count this guess server-side for today's puzzle (archive days don't count).
  const token = readToken(req);
  if (token && day === today()) {
    const player = await findPlayer(env.DB, token).catch(() => null);
    if (player) await trackDailyGuess(env.DB, player, day, result.solved).catch((e) => console.error("trackDailyGuess", e));
  }

  const finish = async (solvedStage: number | null) => {
    ctx.waitUntil(recordDaily(env.DB, day, solvedStage).catch(() => {}));
    const stats = await getDailyStats(env.DB, day).catch(() => null);
    return json({
      done: true,
      solved: solvedStage !== null,
      stage: solvedStage ?? stage,
      newlyLocked: result.newlyLocked.length,
      locked: nowLocked,
      answer: item.text,
      hint: item.hint,
      board: buildBoard(item.text, CONFIG.STAGES - 1, new Set(nowLocked), true),
      stats,
    });
  };

  if (result.solved) return finish(stage);
  if (stage >= CONFIG.STAGES - 1) return finish(null);
  const next = stage + 1;
  return json({
    done: false,
    solved: false,
    stage: next,
    newlyLocked: result.newlyLocked.length,
    locked: nowLocked,
    hint: next >= 2 ? item.hint : null,
    board: buildBoard(item.text, next, new Set(nowLocked), false),
  });
}

// ---------- Solo (endless) ----------
// Stateless like the Daily: the client keeps its own progress; the answer never leaves the server
// until the puzzle is solved or given up.

function findItem(id: string): Item | null {
  const dash = id.lastIndexOf("-");
  if (dash <= 0) return null;
  return PACKS[id.slice(0, dash)]?.items.find((i) => i.id === id) ?? null;
}

async function soloNext(env: Env, req: Request): Promise<Response> {
  const parsed = SoloNextBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Pick at least one pack.");
  const { packs, exclude } = parsed.data;
  const pool = packs.filter((p) => PACKS[p]).flatMap((p) => PACKS[p]!.items);
  if (pool.length === 0) return error(400, "Those packs have no puzzles.");
  const seen = new Set(exclude);
  const fresh = pool.filter((i) => !seen.has(i.id));
  // Everything seen? Start the cycle again rather than running dry.
  const from = fresh.length > 0 ? fresh : pool;
  const item = from[crypto.getRandomValues(new Uint32Array(1))[0]! % from.length]!;
  return json({
    id: item.id,
    pack: PACKS[item.pack]?.name ?? item.pack,
    wordCount: wordTokens(item.text).length,
    stages: CONFIG.STAGES,
    board: buildBoard(item.text, 0, new Set(), false),
    remaining: fresh.length - 1,
    cycled: fresh.length === 0,
  });
}

async function soloGuess(env: Env, req: Request): Promise<Response> {
  const parsed = SoloGuessBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad guess.");
  const { id, guess, stage, reveal } = parsed.data;
  if (!reveal && !guess) return error(400, "Type a guess.");
  const item = findItem(id);
  if (!item) return error(404, "Puzzle not found.");
  const total = wordTokens(item.text).length;
  const locked = [...new Set(parsed.data.locked.filter((i) => i < total))];
  const result = reveal ? { newlyLocked: [] as number[], solved: false } : evaluateGuess(item.text, item.aliases, cleanText(guess), locked);
  const nowLocked = [...locked, ...result.newlyLocked];
  const done = result.solved || stage >= CONFIG.STAGES - 1;
  const next = result.solved ? stage : Math.min(stage + 1, CONFIG.STAGES - 1);
  return json({
    done,
    solved: result.solved,
    stage: next,
    newlyLocked: result.newlyLocked.length,
    locked: nowLocked,
    hint: done || next >= 2 ? item.hint : null,
    board: buildBoard(item.text, next, new Set(nowLocked), done),
    ...(done ? { answer: item.text } : {}),
  });
}

async function soloGiveUp(env: Env, req: Request): Promise<Response> {
  const parsed = SoloGiveUpBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad request.");
  const item = findItem(parsed.data.id);
  if (!item) return error(404, "Puzzle not found.");
  return json({ answer: item.text, hint: item.hint, board: buildBoard(item.text, CONFIG.STAGES - 1, new Set(parsed.data.locked), true) });
}

// ---------- Players, friends, leaderboards ----------

const dayParam = (url: URL) => {
  const d = Number(url.searchParams.get("day") ?? today());
  return Number.isInteger(d) && d >= 1 && d <= today() ? d : today();
};

const meJson = (p: Player) => ({ id: p.id, name: p.name, avatar: p.avatar, hidden: !!p.hidden, streak: liveStreak(p, today()), best: p.best_streak });

async function requirePlayer(env: Env, req: Request): Promise<Player | Response> {
  const token = readToken(req);
  if (!token) return error(401, "Missing player token.");
  return (await findPlayer(env.DB, token)) ?? error(401, "Unknown player. Reload the page.");
}

async function social(env: Env, req: Request, url: URL, ctx: ExecutionContext): Promise<Response | null> {
  const { pathname } = url;
  if (pathname === "/api/me" && req.method === "POST") {
    const token = readToken(req);
    if (!token) return error(401, "Missing player token.");
    const body = (await readJson(req)) as { name?: unknown; avatar?: unknown; hidden?: unknown } | null;
    if (!body || typeof body.name !== "string" || typeof body.avatar !== "string") return error(400, "Pick a name.");
    // New players are capped per IP: each one gets its own rate limits, so free sign-ups would mean free budgets.
    if (!(await findPlayer(env.DB, token)) && (await over(env.REGISTER_LIMITER, `register:${req.headers.get("cf-connecting-ip") ?? "local"}`))) return tooMany();
    const res = await upsertPlayer(env.DB, token, { name: body.name, avatar: body.avatar, hidden: typeof body.hidden === "boolean" ? body.hidden : undefined });
    return "error" in res ? error(400, res.error) : json(meJson(res.player));
  }
  if (pathname === "/api/me" && req.method === "GET") {
    const me = await requirePlayer(env, req);
    if (me instanceof Response) return me;
    // Presence for the friends list ("active 12m ago"): the app calls this on open. At most one write a minute.
    const now = Date.now();
    ctx.waitUntil(env.DB.prepare("UPDATE players SET last_seen = ? WHERE id = ? AND last_seen < ?").bind(now, me.id, now - 60_000).run().catch(() => {}));
    return json(meJson(me));
  }
  const profile = pathname.match(/^\/api\/players\/([A-Z0-9]{6})$/);
  if (profile && req.method === "GET") {
    const p = FRIEND_CODE_RE.test(profile[1]!) ? await publicProfile(env.DB, profile[1]!, today()) : null;
    return p ? json(p) : error(404, "No player with that code.");
  }
  if (pathname === "/api/friends" && req.method === "GET") {
    const me = await requirePlayer(env, req);
    if (me instanceof Response) return me;
    const day = dayParam(url);
    const players = await friendsBoard(env.DB, me, day, today());
    return json({ day, players });
  }
  if (pathname === "/api/friends" && req.method === "POST") {
    const blocked = await limitedReq(env, "create", req, "friend");
    if (blocked) return blocked;
    const me = await requirePlayer(env, req);
    if (me instanceof Response) return me;
    const body = (await readJson(req)) as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!FRIEND_CODE_RE.test(code)) return error(400, "Friend codes are 6 letters and numbers.");
    const res = await addFriend(env.DB, me, code);
    return "error" in res ? error(400, res.error) : json(res);
  }
  const unfriend = pathname.match(/^\/api\/friends\/([A-Z0-9]{6})$/);
  if (unfriend && req.method === "DELETE") {
    const me = await requirePlayer(env, req);
    if (me instanceof Response) return me;
    await removeFriend(env.DB, me, unfriend[1]!);
    return json({ ok: true });
  }
  if (pathname.startsWith("/api/auth/") || pathname === "/api/account") return auth(env, req, url);
  if (pathname.startsWith("/api/push") || pathname.startsWith("/api/invites") || /^\/api\/rooms\/[^/]+\/invites$/.test(pathname)) return invites(env, req, url, ctx);
  if (pathname === "/api/leaderboard" && req.method === "GET") {
    const token = readToken(req);
    const me = token ? await findPlayer(env.DB, token) : null;
    return json(await globalBoard(env.DB, dayParam(url), today(), me));
  }
  return null;
}

async function invites(env: Env, req: Request, url: URL, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = url;
  // Public (it's in every subscription anyway): the page checks it before a guest has a profile.
  if (pathname === "/api/push/key" && req.method === "GET") return json({ key: env.VAPID_PUBLIC_KEY || null });
  const me = await requirePlayer(env, req);
  if (me instanceof Response) return me;
  if (pathname === "/api/push" && req.method === "POST") {
    const sub = parseSubscription(env, await readJson(req));
    if (!sub) return error(400, "Bad push subscription.");
    await saveSubscription(env.DB, me.id, sub);
    return json({ ok: true });
  }
  if (pathname === "/api/push" && req.method === "DELETE") {
    const body = (await readJson(req)) as { endpoint?: unknown } | null;
    if (typeof body?.endpoint !== "string") return error(400, "Missing endpoint.");
    await deleteSubscription(env.DB, me.id, body.endpoint);
    return json({ ok: true });
  }
  if (pathname === "/api/invites" && req.method === "GET") return json({ invites: await listInvites(env, me) });

  const toRoom = pathname.match(/^\/api\/rooms\/([^/]+)\/invites$/);
  if (toRoom && req.method === "POST") {
    if (!CODE_RE.test(toRoom[1]!)) return error(404, "That room doesn't exist.");
    const blocked = await limited(env.CREATE_LIMITER, me.id, "invite");
    if (blocked) return blocked;
    const body = (await readJson(req)) as { friends?: unknown } | null;
    return json({ invited: await inviteToRoom(env, ctx, me, readToken(req)!, toRoom[1]!, body?.friends) });
  }
  const answer = pathname.match(/^\/api\/invites\/([^/]+)\/(accept|decline)$/);
  if (answer && req.method === "POST") {
    if (!INVITE_ID_RE.test(answer[1]!)) return error(404, "No such invite.");
    const blocked = await limited(env.GUESS_LIMITER, me.id, "invite-answer");
    if (blocked) return blocked;
    return json(await answerInvite(env, ctx, me, answer[1]!, answer[2] === "accept" ? "accepted" : "declined"));
  }
  return error(404, "Not found");
}

async function auth(env: Env, req: Request, url: URL): Promise<Response> {
  const { pathname } = url;
  if (pathname.startsWith("/api/auth/google/")) {
    if (!googleEnabled(env)) return error(404, "Not found");
    // Google sends the browser back here: a plain page load, so no token header.
    if (pathname === "/api/auth/google/callback" && req.method === "GET") return googleCallback(env, req, url);
    if (pathname === "/api/auth/google/start" && req.method === "POST") {
      const blocked = await limitedReq(env, "create", req, "auth");
      if (blocked) return blocked;
      const token = readToken(req);
      if (!token) return error(401, "Missing player token.");
      const { url: to, cookie } = await googleStart(env, req, token);
      return new Response(JSON.stringify({ url: to }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": cookie } });
    }
    return error(404, "Not found");
  }

  const me = await requirePlayer(env, req);
  if (me instanceof Response) return me;
  if (pathname === "/api/account" && req.method === "GET") {
    return json({ providers: await linkedProviders(env.DB, me), available: googleEnabled(env) ? ["google"] : [] });
  }
  if (pathname === "/api/auth/signout" && req.method === "POST") {
    // Signing out of a player nothing can sign back into would lose it for good.
    if ((await linkedProviders(env.DB, me)).length === 0) return error(400, "Save your progress first, or you'd lose this player.");
    // This browser's push subscription belongs to the player leaving it.
    const body = (await readJson(req)) as { endpoint?: unknown } | null;
    await signOut(env.DB, readToken(req)!, validEndpoint(env, body?.endpoint) ? { playerId: me.id, endpoint: body.endpoint } : undefined);
    return json({ ok: true });
  }
  return error(404, "Not found");
}

// ---------- Router ----------

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;

    if (pathname.startsWith("/parties/")) {
      // partyserver answers 400 for unknown namespaces (the retired Hub, say). Only Room exists.
      if (!pathname.startsWith("/parties/room/")) return new Response("Not found", { status: 404 });
      const res = await routePartykitRequest(req, env, {
        onBeforeConnect: (_req, lobby) => {
          if (!CODE_RE.test(lobby.name)) return new Response("Invalid room code", { status: 400 });
        },
      });
      return res ?? new Response("Not found", { status: 404 });
    }

    if (pathname.startsWith("/api/")) {
      try {
        if (pathname === "/api/rooms" && req.method === "POST") return (await limitedReq(env, "create", req, "room")) ?? (await createRoom(env, req, ctx));
        const roomMatch = pathname.match(/^\/api\/rooms\/([A-Z]+)$/);
        if (roomMatch && req.method === "GET") return await roomStatus(env, roomMatch[1]!);

        if (pathname === "/api/packs" && req.method === "GET") return json({ packs: builtInSummaries() });

        if (pathname === "/api/daily" && req.method === "GET") return getDaily(url);
        if (pathname === "/api/daily/guess" && req.method === "POST") return (await limitedReq(env, "guess", req, "daily")) ?? (await dailyGuess(env, req, ctx));

        if (pathname === "/api/solo/next" && req.method === "POST") return (await limitedReq(env, "guess", req, "solo")) ?? (await soloNext(env, req));
        if (pathname === "/api/solo/guess" && req.method === "POST") return (await limitedReq(env, "guess", req, "solo")) ?? (await soloGuess(env, req));
        if (pathname === "/api/solo/giveup" && req.method === "POST") return await soloGiveUp(env, req);

        const socialRes = await social(env, req, url, ctx);
        if (socialRes) return socialRes;

        if (pathname === "/api/health") return json({ ok: true, day: today() });
        return error(404, "Not found");
      } catch (e) {
        if (e instanceof InviteError) return error(e.status, e.message);
        console.error(e);
        return error(500, "Something went wrong.");
      }
    }

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
