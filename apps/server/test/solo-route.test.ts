// POST /api/solo/next (#103): the server keeps the player's place per pack; the answer stays on the server.
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, onTestFinished } from "vitest";
import { testHooks } from "../src/content";
import worker from "../src/index";
import { count, db, makePlayer, newToken } from "./helpers";

const e = { ...env, PROGRESS_SECRET: "test-progress-secret" } as unknown as Env;
let n = 0;
async function post(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.103.${n >> 8}.${++n & 255}` };
  if (token) headers["x-initle-token"] = token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }), e, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, text: await res.clone().text(), body: (await res.json()) as any };
}
const next = (body: unknown, token?: string) => post("/api/solo/next", body, token);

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

describe("About this (#92)", () => {
  /** A puzzle of `pack` played to the end by asking for every hint: the replies before the end, the last, a give-up. */
  async function playOut(pack: string, token: string) {
    const p = await next({ packs: [pack] }, token);
    const before = [p.text];
    let s: any = {};
    do {
      s = (await post("/api/solo/guess", { id: p.body.id, guess: "", reveal: true, progress: s.progress }, token)).body;
      if (!s.done) before.push(JSON.stringify(s));
    } while (!s.done);
    const gaveUp = (await post("/api/solo/giveup", { id: p.body.id, progress: null }, token)).body;
    return { id: p.body.id as string, before: before.join("\n"), done: s, gaveUp };
  }

  it("is sent only once the puzzle is done (out of guesses, given up), never by next or a guess before", async () => {
    await db.prepare("UPDATE puzzles SET about = 'Blurb for ' || id WHERE pack_id = 'movies'").run();
    testHooks.forget();
    onTestFinished(async () => {
      await db.prepare("UPDATE puzzles SET about = NULL WHERE pack_id = 'movies'").run();
      testHooks.forget();
    });
    const { token } = await makePlayer();
    const { id, before, done, gaveUp } = await playOut("movies", token);
    expect(before).not.toContain("Blurb");
    expect(before).not.toMatch(/"about"/);
    expect(done).toMatchObject({ done: true, about: `Blurb for ${id}` });
    expect(gaveUp.about).toBe(`Blurb for ${id}`);
  });

  it("is left out when the puzzle has none", async () => {
    const { token } = await makePlayer();
    const { done, gaveUp } = await playOut("idioms", token);
    expect(done.done).toBe(true);
    expect("about" in done).toBe(false);
    expect(typeof gaveUp.answer).toBe("string");
    expect("about" in gaveUp).toBe(false);
  });
});
