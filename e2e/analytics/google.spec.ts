// Google sign-in over plain HTTP (no browser, no real Google), against the `google` stand-in. Runs on the analytics
// Worker: a guest who signs in to an existing account must be merged into it in PostHog with one $create_alias, and of
// the Google profile stored on the sign-in only the photo may reach the app, as the avatar, and nothing PostHog.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER } from "@initle/core";
import { randomBytes } from "node:crypto";
import { AVATAR, apiClient, newToken, okBody, UUID_V7_RE, type ApiClient } from "../support/api";
import { queryDatabase } from "../support/database";
import { expect, test } from "../support/fixtures";
import { GOOGLE_CLIENT_ID, OTHER_APP_CODE, REJECTED_CODE, googleProfileOf } from "../support/stubs/google";
import { COMMON_PROPERTIES, GAME_OPENED, type PostHogStub } from "../support/stubs/posthog";

const PRODUCTION_ORIGIN = "https://initle.enry.ch";
const STATE_COOKIE = "initle_g";
/** Where the callback leaves the token of the player signed into, for the page to take. */
const SIGNED_IN_COOKIE = "initle_gt";
/** The cookie's name over https, where the __Host- prefix applies. */
const SECURE_STATE_COOKIE = `__Host-${STATE_COOKIE}`;
const ALIAS_EVENT = "$create_alias";

type Device = { api: ApiClient; id: string };
type SignInStart = { url: URL; state: string; cookie: string };

/** A Google user id unique to this test. */
const newGoogleUser = (name: string) => `${name}-${randomBytes(4).toString("hex")}`;

/** A device with a new player, as the app sends its requests: with the page's host and protocol. */
async function newDevice(baseURL: string, name: string, headers: Record<string, string> = {}): Promise<Device> {
  const api = apiClient(baseURL, { token: newToken(), headers: { [PAGE_HOST_HEADER]: new URL(baseURL).host, [PAGE_PROTO_HEADER]: "http:", ...headers } });
  const me = okBody(await api.post("/api/me", { name, avatar: AVATAR }), `create ${name}`);
  return { api, id: me.id };
}

const playerOf = async (device: Device) => okBody(await device.api.get("/api/me"), "GET /api/me").id;
const isSignedIn = async (device: Device) => okBody(await device.api.get("/api/account"), "the account").providers.includes("google");
const signOut = (device: Device) => device.api.post("/api/auth/signout", {});

async function startSignIn(device: Device): Promise<SignInStart> {
  const res = await device.api.post("/api/auth/google/start", {});
  const url = new URL(okBody(res, "start").url);
  const cookie = (res.headers.getSetCookie()[0] ?? "").split(";")[0];
  expect(cookie.startsWith(`${STATE_COOKIE}=`), `the state cookie: ${cookie}`).toBe(true);
  return { url, state: url.searchParams.get("state")!, cookie };
}

/**
 * What the browser of `device` does when Google sends it back: the `google` result the app is shown. Signed in, the
 * page then takes the token of the player it is now from the cookie the callback left, as the app does.
 */
async function finishSignIn(baseURL: string, device: Device, params: Record<string, string>, cookie: string | null) {
  const res = await fetch(`${baseURL}/api/auth/google/callback?${new URLSearchParams(params)}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
  expect(res.status).toBe(302);
  const back = new URL(res.headers.get("location")!);
  expect(back.pathname).toBe("/friends");
  const signedIn = res.headers.getSetCookie().find((c) => c.startsWith(`${SIGNED_IN_COOKIE}=`));
  if (signedIn) okBody(await device.api.post("/api/auth/google/finish", {}, { headers: { cookie: signedIn.split(";")[0]! } }), "taking the token");
  return back.searchParams.get("google");
}

/** Continue with Google as `googleUser`, start to finish. */
async function signIn(baseURL: string, device: Device, googleUser: string) {
  const start = await startSignIn(device);
  return finishSignIn(baseURL, device, { code: googleUser, state: start.state }, start.cookie);
}

/**
 * The device's private account id, as PostHog sees it: the distinct_id of the game_opened that opening the app
 * (GET /api/me) sends. Also checks the event's is_signed_in.
 */
async function accountIdOf(posthog: PostHogStub, device: Device, signedIn: boolean) {
  // Events of earlier opens may still be on their way: let them land first.
  await posthog.waitForStrayEvents();
  const before = posthog.events.length;
  await device.api.get("/api/me");
  await expect.poll(() => posthog.events.length, { message: "the game_opened of an open" }).toBeGreaterThan(before);
  const { properties } = posthog.events[before];
  expect(properties.distinct_id).toMatch(UUID_V7_RE);
  expect(properties.is_signed_in).toBe(signedIn);
  return properties.distinct_id!;
}

/** The profile stored on `googleUser`'s sign-in. */
const storedProfile = (googleUser: string) => queryDatabase("analytics", "SELECT email, name, picture_url FROM identities WHERE provider = 'google' AND subject = ?", [googleUser]);

const aliases = (posthog: PostHogStub) => posthog.events.filter((event) => event.event === ALIAS_EVENT);

test("start: Google's auth URL for this app, its callback on this host", async ({ baseURL, google: _google, stubPorts }) => {
  const device = await newDevice(baseURL!, "Tester A");
  expect(okBody(await device.api.get("/api/account"), "the account").available).toEqual(["google"]);
  expect(await isSignedIn(device)).toBe(false);
  expect((await signOut(device)).status, "signing out a player nothing can sign back into").toBe(400);
  const { url } = await startSignIn(device);
  expect(url.origin + url.pathname).toBe(`http://localhost:${stubPorts.google}/auth`);
  expect(url.searchParams.get("client_id")).toBe(GOOGLE_CLIENT_ID);
  expect(url.searchParams.get("scope")).toBe("openid email profile");
  expect(url.searchParams.get("redirect_uri")).toBe(`http://${new URL(baseURL!).host}/api/auth/google/callback`);
});

test("a page claiming another host never gets the browser sent there", async ({ baseURL, google: _google }) => {
  // Anyone can register initle.<name>.workers.dev.
  const device = await newDevice(baseURL!, "Tester A", { [PAGE_HOST_HEADER]: "initle.evil.workers.dev", [PAGE_PROTO_HEADER]: "https:" });
  const res = await device.api.post("/api/auth/google/start", {});
  const url = new URL(okBody(res, "start").url);
  expect(url.searchParams.get("redirect_uri")).toBe(`${PRODUCTION_ORIGIN}/api/auth/google/callback`);
  expect((res.headers.getSetCookie()[0] ?? "").split("=")[0]).toBe(SECURE_STATE_COOKIE);
  const back = await fetch(`${baseURL}/api/auth/google/callback?${new URLSearchParams({ state: url.searchParams.get("state")!, code: "x" })}`, { redirect: "manual" });
  // wrangler dev rewrites the production origin in a Location header to its local address.
  expect([PRODUCTION_ORIGIN, new URL(baseURL!).origin]).toContain(new URL(back.headers.get("location")!).origin);
});

test("a new account: saved to the device's player, each state works once, only in the browser that started it", async ({ baseURL, google: _google }) => {
  const alice = newGoogleUser("alice");
  const device = await newDevice(baseURL!, "Tester A");
  const start = await startSignIn(device);
  // Someone else's browser (no cookie) opening the link links nothing, and doesn't spoil it for this browser.
  expect(await finishSignIn(baseURL!, device, { code: alice, state: start.state }, null)).toBe("expired");
  expect(await isSignedIn(device)).toBe(false);
  expect(await finishSignIn(baseURL!, device, { code: alice, state: start.state }, start.cookie)).toBe("ok");
  expect(await isSignedIn(device)).toBe(true);
  expect(await finishSignIn(baseURL!, device, { code: alice, state: start.state }, start.cookie)).toBe("expired");
  expect(await playerOf(device)).toBe(device.id);
  expect(await signIn(baseURL!, device, alice)).toBe("ok");
});

test("a known account on another device: switches to its player, drops the guest, one alias guest -> account", async ({ baseURL, google: _google, posthog }) => {
  const alice = newGoogleUser("alice");
  const a = await newDevice(baseURL!, "Tester A");
  expect(await signIn(baseURL!, a, alice)).toBe("ok");
  const aAccount = await accountIdOf(posthog, a, true);
  const b = await newDevice(baseURL!, "Tester B");
  const bAccount = await accountIdOf(posthog, b, false);
  expect(bAccount).not.toBe(aAccount);

  const aliasesBefore = aliases(posthog).length;
  expect(await signIn(baseURL!, b, alice)).toBe("ok");
  expect(await playerOf(b)).toBe(a.id);
  expect((await apiClient(baseURL!).get(`/api/players/${b.id}`)).status).toBe(404);
  await expect.poll(() => aliases(posthog).length, { message: "the alias of B's guest" }).toBeGreaterThan(aliasesBefore);
  await posthog.waitForStrayEvents();
  const merged = aliases(posthog).slice(aliasesBefore);
  expect(merged).toHaveLength(1);
  expect(merged[0].properties).toMatchObject({ distinct_id: aAccount, alias: bAccount });
  expect(merged[0].properties).not.toHaveProperty("$process_person_profile");
});

test("signing out: the device forgets the player, which stays and can be signed back into", async ({ baseURL, google: _google }) => {
  const alice = newGoogleUser("alice");
  const a = await newDevice(baseURL!, "Tester A");
  const b = await newDevice(baseURL!, "Tester B");
  expect(await signIn(baseURL!, a, alice)).toBe("ok");
  expect(await signIn(baseURL!, b, alice)).toBe("ok");
  expect((await signOut(b)).status).toBe(200);
  // The app drops the token and starts again as a new guest; the player stays and can be signed back into.
  expect((await apiClient(baseURL!).get(`/api/players/${a.id}`)).status).toBe(200);
  expect(await playerOf(a)).toBe(a.id);
  const fresh = await newDevice(baseURL!, "Tester B2");
  expect(await signIn(baseURL!, fresh, alice)).toBe("ok");
  expect(await playerOf(fresh)).toBe(a.id);
});

test("failures at Google: cancelled, a rejected code, another app's token, an unknown state", async ({ baseURL, google: _google }) => {
  const device = await newDevice(baseURL!, "Tester C");
  const cancelled = await startSignIn(device);
  expect(await finishSignIn(baseURL!, device, { error: "access_denied", state: cancelled.state }, cancelled.cookie)).toBe("denied");
  expect(await signIn(baseURL!, device, REJECTED_CODE)).toBe("failed");
  expect(await signIn(baseURL!, device, OTHER_APP_CODE)).toBe("failed");
  expect(await finishSignIn(baseURL!, device, { code: newGoogleUser("carol"), state: "0".repeat(32) }, `${STATE_COOKIE}=abc`)).toBe("expired");
  expect(await isSignedIn(device)).toBe(false);
});

test("a saved player isn't dropped, nor merged, when its device switches to another account", async ({ baseURL, google: _google, posthog }) => {
  const [alice, carol] = [newGoogleUser("alice"), newGoogleUser("carol")];
  const a = await newDevice(baseURL!, "Tester A");
  expect(await signIn(baseURL!, a, alice)).toBe("ok");
  const c = await newDevice(baseURL!, "Tester C");
  expect(await signIn(baseURL!, c, carol)).toBe("ok");
  const carolAccount = await accountIdOf(posthog, c, true);
  expect(await signIn(baseURL!, c, alice)).toBe("ok");
  await posthog.waitForStrayEvents();
  expect(aliases(posthog).filter((event) => event.properties.alias === carolAccount)).toEqual([]);
  expect(await playerOf(c)).toBe(a.id);
  expect((await apiClient(baseURL!).get(`/api/players/${c.id}`)).status).toBe(200);
});

test("the Google name, email and photo are stored on the sign-in; the app gets only the photo, as the avatar, and PostHog none of them", async ({ baseURL, google: _google, posthog }) => {
  const ada = newGoogleUser("ada");
  const { email, name, picture } = googleProfileOf(ada);
  const profile = [email, name, picture];
  const device = await newDevice(baseURL!, "Tester A");
  const eventsBefore = posthog.events.length;
  expect(await signIn(baseURL!, device, ada)).toBe("ok");
  expect(await storedProfile(ada)).toEqual([{ email, name, picture_url: picture }]);

  const [me, account, publicProfile] = [await device.api.get("/api/me"), await device.api.get("/api/account"), await apiClient(baseURL!).get(`/api/players/${device.id}`)];
  for (const res of [me, account, publicProfile]) for (const value of [email, name]) expect(res.text, `${res.status} ${res.text}`).not.toContain(value);
  expect(account.text).not.toContain(picture);
  for (const res of [me, publicProfile]) {
    expect(res.body.avatar).toEqual({ kind: "photo", photoUrl: picture, emoji: AVATAR });
    expect(JSON.stringify({ ...res.body, avatar: null }), "the photo outside the avatar").not.toContain(picture);
  }
  const accountId = await accountIdOf(posthog, device, true);
  const opened = posthog.events.filter((event) => event.event === GAME_OPENED && event.properties.distinct_id === accountId);
  for (const event of opened) expect(Object.keys(event.properties).sort()).toEqual(COMMON_PROPERTIES);
  const sent = JSON.stringify(posthog.events.slice(eventsBefore));
  for (const value of profile) expect(sent).not.toContain(value);
});
