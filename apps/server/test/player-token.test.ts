// Who a request is (#259): a token the server signed, whose `sub` is the player's account id. Devices from before
// still send the random token they made themselves, found in `devices`, and are handed a signed one.
import { TOKEN_HEADER, readJwt, sha256Hex, signJwt } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { PLAYER_TOKEN_SECRET as SECRET, count, db, makePlayer, newToken } from "./helpers";

let n = 0;
const freshIp = () => `10.59.${++n >> 8}.${n & 255}`;

async function getMe(token: string, e: Env = env) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request("https://initle.test/api/me", { headers: { [TOKEN_HEADER]: token, "cf-connecting-ip": freshIp() } }), e, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, token: res.headers.get(TOKEN_HEADER), me: (await res.json()) as { id: string } | null };
}

const accountOfFriendCode = async (code: string) =>
  (await db.prepare("SELECT account_id FROM players WHERE friend_code = ?").bind(code).first<{ account_id: string }>())!.account_id;

/** A player from before signed tokens: a random device token, stored hashed in `devices`. */
async function legacyDevice() {
  const { player } = await makePlayer("Legacy");
  const token = newToken();
  await db.prepare("INSERT INTO devices (token_hash, player_id, created_at) VALUES (?, ?, 0)").bind(await sha256Hex(token), player.id).run();
  return { player, token };
}

describe("a new device", () => {
  it("gets its player on its first request, and a token signed for that player's account id", async () => {
    const first = await getMe(newToken());
    expect(first.status).toBe(200);
    expect(await readJwt(SECRET, first.token!)).toEqual({ sub: await accountOfFriendCode(first.me!.id) });
  });

  it("is that player on every request with the token, which is not sent again", async () => {
    const first = await getMe(newToken());
    const again = await getMe(first.token!);
    expect(again.me!.id).toBe(first.me!.id);
    expect(again.token).toBeNull();
  });

  it("is stored nowhere: no devices row is written", async () => {
    const before = await count("devices");
    await getMe(newToken());
    expect(await count("devices")).toBe(before);
  });
});

describe("a device with a token from before signed tokens", () => {
  it("keeps its player and is handed that player's signed token", async () => {
    const legacy = await legacyDevice();
    const res = await getMe(legacy.token);
    expect(res.me!.id).toBe(legacy.player.friend_code);
    expect(await readJwt(SECRET, res.token!)).toEqual({ sub: legacy.player.account_id });
    expect((await getMe(res.token!)).me!.id).toBe(legacy.player.friend_code);
  });
});

describe("a token that doesn't check out", () => {
  it("signed with another secret (the secret was rotated) starts again as a new player", async () => {
    const { player } = await makePlayer("Before rotation");
    const res = await getMe(await signJwt("an-old-secret", { sub: player.account_id }));
    expect(res.me!.id).not.toBe(player.friend_code);
    expect(await readJwt(SECRET, res.token!)).toEqual({ sub: await accountOfFriendCode(res.me!.id) });
  });

  it("for an account that is gone starts again as a new player", async () => {
    const { player, token } = await makePlayer("Gone");
    await db.prepare("DELETE FROM players WHERE id = ?").bind(player.id).run();
    const res = await getMe(token);
    expect(res.me!.id).not.toBe(player.friend_code);
    expect(res.token).not.toBe(token);
  });
});

describe("without PLAYER_TOKEN_SECRET", () => {
  it("nobody can be told who they are: a 503, and no player is made", async () => {
    const before = await count("players");
    const res = await getMe(newToken(), { ...env, PLAYER_TOKEN_SECRET: undefined } as unknown as Env);
    expect(res.status).toBe(503);
    expect(await count("players")).toBe(before);
  });
});
