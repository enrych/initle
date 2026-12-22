// Calls to other services give up: a hung Google or push service never holds a request or the reminder queue.
import { b64url, fromB64url, PAGE_HOST_HEADER, PAGE_PROTO_HEADER } from "@initle/core";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { googleCallback, googleStart } from "../src/auth/google";
import { sendTo } from "../src/push/push";
import { newToken } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

/** A fetch that never answers unless its signal aborts it. Records each call's signal. */
function hungFetch() {
  const signals: (AbortSignal | undefined)[] = [];
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
    signals.push(init?.signal ?? undefined);
    return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
  });
  return signals;
}

describe("timeouts", () => {
  it("the Google token exchange carries a timeout", async () => {
    const SECRET = "test-progress-secret";
    const genv = { ...env, PROGRESS_SECRET: SECRET, GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s" } as Env;
    const page = new Request("http://localhost:8787/api/auth/google/start", { method: "POST", headers: { [PAGE_HOST_HEADER]: "localhost:8787", [PAGE_PROTO_HEADER]: "http:" } });
    const { url, cookie } = await googleStart(genv, page, newToken(), SECRET);
    const signals = hungFetch();
    const back = new URL(`http://localhost:8787/api/auth/google/callback?state=${new URL(url).searchParams.get("state")}&code=x`);
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
    void googleCallback(genv, new Request(back, { headers: { cookie: cookie.split(";")[0]! } }), back, ctx);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it("every push carries a timeout", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const point = b64url(new Uint8Array([4, ...fromB64url(jwk.x!), ...fromB64url(jwk.y!)]));
    const penv = { ...env, VAPID_PRIVATE_KEY: jwk.d!, VAPID_PUBLIC_KEY: point } as Env;
    const signals = hungFetch();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/t", p256dh: point, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
    void sendTo(penv, [sub], { kind: "streak", tag: "t", url: "/", title: "t", body: "b" }, 60, "normal");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });
});
