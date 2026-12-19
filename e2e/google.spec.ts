// Google sign-in over plain HTTP (no browser, no real Google), against the `google` stand-in. Runs on the analytics
// Worker: a guest who signs in to an existing account must be merged into it in PostHog with one $create_alias.
import { assert, expect, fetch, newToken, sleep, test } from "./fixtures";
import { randomBytes } from "node:crypto";

const CLIENT_ID = "test-client";
const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const eq = (got: unknown, want: unknown, what: string) => expect(got, what).toBe(want);

test("Google sign-in: new and known accounts, other devices, failures", async ({ baseURL, google: _google, posthog, ports }) => {
  const BASE = baseURL!;
  // Google user ids unique to this run.
  const RUN = randomBytes(4).toString("hex");
  const ALICE = `alice-${RUN}`;
  const CAROL = `carol-${RUN}`;
  const { events } = posthog;
  const aliases = () => events.filter((e) => e.event === "$create_alias");
  type Device = { headers: Record<string, string>; id: string };
  /**
   * The device's private account id, as PostHog sees it: the distinct_id of the game_opened that opening the app
   * (GET /api/me) sends. Also checks the event's is_signed_in against `signedIn`.
   */
  async function accountOf(d: Device, signedIn: boolean) {
    // Let the game_opened of any earlier GET /api/me land first.
    await sleep(300);
    const before = events.length;
    await fetch(`${BASE}/api/me`, { headers: d.headers });
    for (let i = 0; i < 60 && events.length === before; i++) await sleep(50);
    const p = events.slice(before)[0]?.properties;
    assert(V7.test(p?.distinct_id ?? ""), `no account id for a device: ${JSON.stringify(p)}`);
    eq(p.is_signed_in, signedIn, "is_signed_in");
    return p.distinct_id as string;
  }

  const host = new URL(BASE).host;
  async function device(name: string): Promise<Device> {
    const headers = { "content-type": "application/json", "x-initle-token": newToken(18), "x-initle-host": host, "x-initle-proto": "http:" };
    const res = await fetch(`${BASE}/api/me`, { method: "POST", headers, body: JSON.stringify({ name, avatar: "🦊" }) });
    assert(res.ok, `couldn't create player ${name}: ${res.status}`);
    return { headers, id: (await res.json()).id };
  }
  const me = async (d: Device) => (await (await fetch(`${BASE}/api/me`, { headers: d.headers })).json()).id;
  const account = async (d: Device) => (await fetch(`${BASE}/api/account`, { headers: d.headers })).json();
  const signedIn = async (d: Device) => (await account(d)).providers.includes("google");

  async function start(d: Device) {
    const res = await fetch(`${BASE}/api/auth/google/start`, { method: "POST", headers: d.headers, body: "{}" });
    assert(res.ok, `start returned ${res.status}`);
    const url = new URL((await res.json()).url);
    const cookie = (res.headers.getSetCookie()[0] ?? "").split(";")[0];
    assert(cookie.startsWith("initle_g="), "start didn't set the initle_g cookie");
    return { url, state: url.searchParams.get("state")!, cookie };
  }
  /** What the browser does after Google sends it back. Returns the `google` result the app is shown. */
  async function callback(params: Record<string, string>, cookie: string | null) {
    const res = await fetch(`${BASE}/api/auth/google/callback?${new URLSearchParams(params)}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
    eq(res.status, 302, "callback status");
    const to = new URL(res.headers.get("location")!);
    eq(to.pathname, "/friends", "callback redirect path");
    return to.searchParams.get("google");
  }
  const flow = async (d: Device, sub: string) => {
    const s = await start(d);
    return callback({ code: sub, state: s.state }, s.cookie);
  };
  const signOut = async (d: Device) => fetch(`${BASE}/api/auth/signout`, { method: "POST", headers: d.headers, body: "{}" });

  // Device A continues with Google account ALICE: a new account is saved to A's player.
  const a = await device("Tester A");
  eq(JSON.stringify((await account(a)).available), '["google"]', "available providers");
  eq(await signedIn(a), false, "signed in before Google");
  eq((await signOut(a)).status, 400, "signing out a player nothing can sign back into");
  const s = await start(a);
  eq(s.url.origin + s.url.pathname, `http://localhost:${ports.google}/auth`, "auth URL");
  eq(s.url.searchParams.get("client_id"), CLIENT_ID, "client_id");
  eq(s.url.searchParams.get("scope"), "openid", "scope");
  eq(s.url.searchParams.get("redirect_uri"), `http://${host}/api/auth/google/callback`, "redirect_uri");

  // A page claiming another host (anyone can register initle.<name>.workers.dev) never gets the browser sent there.
  const evil = await fetch(`${BASE}/api/auth/google/start`, { method: "POST", headers: { ...a.headers, "x-initle-host": "initle.evil.workers.dev", "x-initle-proto": "https:" }, body: "{}" });
  const evilUrl = new URL((await evil.json()).url);
  eq(evilUrl.searchParams.get("redirect_uri"), "https://initle.enry.ch/api/auth/google/callback", "redirect_uri for an unknown host");
  const back = await fetch(`${BASE}/api/auth/google/callback?${new URLSearchParams({ state: evilUrl.searchParams.get("state")!, code: "x" })}`, { redirect: "manual" });
  // (wrangler dev rewrites https://initle.enry.ch in a Location header to its local address.)
  const backTo = new URL(back.headers.get("location")!).origin;
  assert(backTo === "https://initle.enry.ch" || backTo === new URL(BASE).origin, `callback for an unknown host redirected to ${backTo}`);
  eq((evil.headers.getSetCookie()[0] ?? "").split("=")[0], "__Host-initle_g", "cookie name over https");

  // Someone else's browser (no cookie) opening the link must not link anything, nor spoil it for this browser.
  eq(await callback({ code: ALICE, state: s.state }, null), "expired", "callback without cookie");
  eq(await signedIn(a), false, "signed in after a cookie-less callback");
  eq(await callback({ code: ALICE, state: s.state }, s.cookie), "ok", "continue with a new account");
  eq(await signedIn(a), true, "signed in after Google");
  // Each state works once.
  eq(await callback({ code: ALICE, state: s.state }, s.cookie), "expired", "reused state");
  eq(await me(a), a.id, "device A keeps its player");
  eq(await flow(a, ALICE), "ok", "continue with the same account again");

  // Device B continues with ALICE: a known account switches B to A's player; B's unsaved guest is dropped,
  // and analytics merges B's guest history into A's account (one alias: guest -> account).
  const aAccount = await accountOf(a, true);
  const b = await device("Tester B");
  const bAccount = await accountOf(b, false);
  eq(bAccount !== aAccount, true, "guest B has its own account id");
  const aliasesBefore = aliases().length;
  eq(await flow(b, ALICE), "ok", "continue on another device");
  eq(await me(b), a.id, "device B after signing in");
  eq((await fetch(`${BASE}/api/players/${b.id}`)).status, 404, "device B's unsaved guest profile after signing in");
  for (let i = 0; i < 60 && aliases().length === aliasesBefore; i++) await sleep(50);
  await sleep(300);
  const merged = aliases().slice(aliasesBefore);
  eq(merged.length, 1, "alias events after device B signs in");
  eq(merged[0].properties.distinct_id, aAccount, "alias target (the account)");
  eq(merged[0].properties.alias, bAccount, "alias source (B's guest account)");
  eq("$process_person_profile" in merged[0].properties, false, "the alias is sent with a person profile");

  // Sign out: the device forgets the player, the player stays and can be signed back into.
  eq((await signOut(b)).status, 200, "sign out");
  // (The app starts a new guest with a new token. The old token alone just gets a new guest player.)
  eq((await me(b)) !== a.id, true, "device B's token after signing out");
  eq((await fetch(`${BASE}/api/players/${a.id}`)).status, 200, "player A after device B signs out");
  eq(await me(a), a.id, "device A after device B signs out");
  const b2 = await device("Tester B2");
  eq(await flow(b2, ALICE), "ok", "sign back in on a fresh guest");
  eq(await me(b2), a.id, "fresh guest after signing back in");

  // Failures at Google.
  const c = await device("Tester C");
  const cancelled = await start(c);
  eq(await callback({ error: "access_denied", state: cancelled.state }, cancelled.cookie), "denied", "cancelled at Google");
  eq(await flow(c, "bad"), "failed", "rejected code");
  eq(await flow(c, "wrong-aud"), "failed", "ID token for another app");
  eq(await callback({ code: CAROL, state: "0".repeat(32) }, "initle_g=abc"), "expired", "unknown state");
  eq(await signedIn(c), false, "device C after failures");
  // A saved player isn't dropped when its device switches to another, and isn't merged into it either.
  eq(await flow(c, CAROL), "ok", "save carol");
  const carolAccount = await accountOf(c, true);
  eq(await flow(c, ALICE), "ok", "carol's device switches to alice");
  await sleep(500);
  eq(aliases().filter((e) => e.properties.alias === carolAccount).length, 0, "aliases for carol's saved account");
  eq(await me(c), a.id, "device C after switching");
  eq((await fetch(`${BASE}/api/players/${c.id}`)).status, 200, "carol's saved player still exists");
});
