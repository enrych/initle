// Read replication (#94): every /api request runs in one D1 session and hands the page its bookmark.
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { BOOKMARK_HEADER } from "../src/platform/d1-session";
import { newToken } from "./helpers";

/** The constraint or bookmark each request's session was opened with. */
function spied() {
  const opened: string[] = [];
  const DB = new Proxy(env.DB, {
    get(target, key) {
      if (key === "withSession") return (c: string) => (opened.push(c), target.withSession(c as D1SessionConstraint));
      const v = Reflect.get(target, key);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { e: { ...env, DB } as Env, opened };
}

async function call(e: Env, path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  const ctx = createExecutionContext();
  const headers = { "x-initle-token": newToken(), "cf-connecting-ip": "10.94.0.1", ...init.headers };
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { ...init, headers }) as Parameters<typeof worker.fetch>[0], e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("D1 sessions", () => {
  it("a GET may read a replica, no older than the bookmark it sent; anything else starts on the primary", async () => {
    const { e, opened } = spied();
    expect((await call(e, "/api/me")).status).toBe(200);
    await call(e, "/api/me", { headers: { [BOOKMARK_HEADER]: "0000000a-00000001-00004f8a-1b2c" } });
    await call(e, "/api/me", { headers: { [BOOKMARK_HEADER]: "not a bookmark; drop table" } });
    await call(e, "/api/me", { method: "POST", body: JSON.stringify({ name: "Ses", avatar: "fox" }), headers: { "content-type": "application/json" } });
    expect(opened).toEqual(["first-unconstrained", "0000000a-00000001-00004f8a-1b2c", "first-unconstrained", "first-primary"]);
  });

  it("sign-in GETs (the Google callback writes; /api/account follows it) start on the primary", async () => {
    const { e, opened } = spied();
    await call(e, "/api/auth/google/callback?state=x");
    await call(e, "/api/account");
    expect(opened).toEqual(["first-primary", "first-primary"]);
  });

  it("answers with the session's bookmark when there is one", async () => {
    const bookmark = (await call(env, "/api/me")).headers.get(BOOKMARK_HEADER);
    // Local D1 may not issue bookmarks; when it does, the page gets it.
    if (bookmark !== null) expect(bookmark).toMatch(/^[0-9a-f-]+$/i);
  });
});
