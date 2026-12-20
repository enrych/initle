// POST /api/solo/next (#103): the server keeps the player's place per pack; the answer stays on the server.
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { count, makePlayer, newToken } from "./helpers";

const e = { ...env, PROGRESS_SECRET: "test-progress-secret" } as unknown as Env;
let n = 0;
async function next(body: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.103.0.${++n}` };
  if (token) headers["x-initle-token"] = token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request("https://initle.test/api/solo/next", { method: "POST", headers, body: JSON.stringify(body) }), e, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, text: await res.clone().text(), body: (await res.json()) as any };
}

describe("POST /api/solo/next", () => {
  it("keeps the player's place on the server: the same player never gets a repeat while the pack lasts", async () => {
    const { player, token } = await makePlayer();
    const got = new Set<string>();
    for (let k = 0; k < 20; k++) {
      const res = await next({ packs: ["books"] }, token);
      expect(res.status).toBe(200);
      expect(res.body.cycled).toBe(false);
      got.add(res.body.id);
    }
    expect(got.size).toBe(20);
    expect(await count("solo_progress", "player_id = ? AND pack_id = 'books' AND cycle = 0 AND position = 20", player.id)).toBe(1);
  });

  it("an older client's `exclude` list is ignored, not refused", async () => {
    const { token } = await makePlayer();
    const res = await next({ packs: ["idioms"], exclude: ["idioms-1", "idioms-2"] }, token);
    expect(res.status).toBe(200);
    expect(res.body.id).toMatch(/^idioms-\d+$/);
  });

  it("never sends the answer or the hint", async () => {
    const res = await next({ packs: ["movies"] }, newToken());
    expect(Object.keys(res.body).sort()).toEqual(["board", "cycled", "id", "pack", "remaining", "stages", "wordCount"]);
    expect(res.text).not.toMatch(/"(answer|hint|text|aliases)"/);
  });

  it("refuses no packs, and packs that don't exist", async () => {
    expect((await next({ packs: [] }, newToken())).status).toBe(400);
    expect((await next({ packs: ["nosuchpack"] }, newToken())).status).toBe(400);
  });
});
