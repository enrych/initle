// In-app feedback (#141): POST /api/feedback stores each submission, then emails it to the owner.
import type { FeedbackRequest } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { BACK_SOON } from "../src/platform/maintenance";
import { BUDGETS } from "../src/platform/rate-limits";
import { deleteAccount } from "../src/players/players";
import { count, db, makePlayer } from "./helpers";

const OWNER = "owner@example.com";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const VALID: FeedbackRequest = { kind: "bug", message: "The timer froze in round 3.", page: "/r/BCDF", appVersion: "abc123def456", roomCode: "BCDF" };

/** An env whose email binding records what it is sent (or fails, with `fails`). */
function withEmail(opts: { to?: string | null; fails?: boolean } = {}) {
  const sent: EmailMessageBuilder[] = [];
  const FEEDBACK_EMAIL = {
    send: async (message: EmailMessageBuilder) => {
      if (opts.fails) throw Object.assign(new Error("Recipient is not verified"), { code: "E_RECIPIENT_NOT_ALLOWED" });
      sent.push(message);
      return { messageId: `<${sent.length}@test>` };
    },
  };
  const to = opts.to === undefined ? OWNER : opts.to;
  const testEnv = { ...env, FEEDBACK_EMAIL, FEEDBACK_TO: to ?? undefined, MAINTENANCE: "" } as unknown as Env;
  return { env: testEnv, sent };
}

let n = 0;
/** A fresh client IP per call, so tests never share an IP budget by accident. */
const freshIp = () => `10.141.${++n >> 8}.${n & 255}`;

async function post(body: unknown, init: { token?: string; ip?: string; env: Env }) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": init.ip ?? freshIp(), "user-agent": IPHONE_SAFARI };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request("https://initle.test/api/feedback", { method: "POST", headers, body: JSON.stringify(body) }), init.env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as unknown };
}

const rowsOf = (playerId: number) => db.prepare("SELECT * FROM feedback WHERE player_id = ? ORDER BY id").bind(playerId).all<Record<string, unknown>>().then((r) => r.results);

afterEach(() => vi.restoreAllMocks());

describe("POST /api/feedback", () => {
  it("stores the feedback with its context, then emails it to the owner", async () => {
    const { token, player } = await makePlayer("Fia");
    const email = withEmail();
    const res = await post({ ...VALID, contact: "  fia@example.com  " }, { token, env: email.env });

    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(await rowsOf(player.id)).toEqual([
      expect.objectContaining({
        kind: "bug",
        message: "The timer froze in round 3.",
        contact: "fia@example.com",
        page: "/r/BCDF",
        app_version: "abc123def456",
        os: "iOS",
        browser: "Safari",
        room_code: "BCDF",
        daily_date: null,
      }),
    ]);
    expect(email.sent).toHaveLength(1);
    const [sent] = email.sent;
    expect(sent).toMatchObject({ to: OWNER, from: { email: env.FEEDBACK_FROM }, replyTo: "fia@example.com" });
    expect(sent!.subject).toBe("Initle bug: The timer froze in round 3.");
    for (const part of ["The timer froze in round 3.", "fia@example.com", "/r/BCDF", "abc123def456", "iOS", "Safari", "BCDF"]) expect(sent!.text).toContain(part);
  });

  it("keeps the feedback and answers ok when the email fails, logging why", async () => {
    const { token, player } = await makePlayer();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ ...VALID, kind: "idea", message: "Add a dark mode" }, { token, env: withEmail({ fails: true }).env });

    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(await rowsOf(player.id)).toEqual([expect.objectContaining({ kind: "idea", message: "Add a dark mode" })]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("Emailing feedback"), expect.stringContaining("Recipient is not verified"));
  });

  it("answers 500 when the feedback can't be saved, logging the statement and never the message or the contact (#208)", async () => {
    const { token } = await makePlayer();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.exec("CREATE TRIGGER refuse_feedback BEFORE INSERT ON feedback BEGIN SELECT RAISE(ABORT, 'feedback refused'); END");
    try {
      expect(await post({ ...VALID, contact: "fia@example.com" }, { token, env: withEmail().env })).toEqual({ status: 500, body: { error: "Something went wrong." } });
    } finally {
      await db.exec("DROP TRIGGER refuse_feedback");
    }

    const text = logged.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
    for (const part of [VALID.message, "fia@example.com"]) expect(text).not.toContain(part);
    expect(text).toMatch(/^500 POST \/api\/feedback: Failed query: insert into "feedback" /);
    expect(text).toContain("feedback refused");
  });

  it("only stores the feedback when no recipient is set", async () => {
    const { token, player } = await makePlayer();
    const email = withEmail({ to: null });
    expect((await post(VALID, { token, env: email.env })).status).toBe(200);
    expect(await count("feedback", "player_id = ?", player.id)).toBe(1);
    expect(email.sent).toEqual([]);
  });

  it("has no reply address for a contact that isn't an email, and keeps a Daily's date", async () => {
    const { token, player } = await makePlayer();
    const email = withEmail();
    const daily = { kind: "other", message: "Loved today's one", contact: "@fia on Discord", page: "/daily", appVersion: "abc", dailyDate: "2026-12-15" };
    expect((await post(daily, { token, env: email.env })).status).toBe(200);
    expect(await rowsOf(player.id)).toEqual([expect.objectContaining({ contact: "@fia on Discord", room_code: null, daily_date: "2026-12-15" })]);
    expect(email.sent[0]!.replyTo).toBeUndefined();
  });

  it("drops a submission whose honeypot is filled, answering as if it were kept", async () => {
    const { token, player } = await makePlayer();
    const email = withEmail();
    expect(await post({ ...VALID, website: "https://spam.example" }, { token, env: email.env })).toEqual({ status: 200, body: { ok: true } });
    expect(await count("feedback", "player_id = ?", player.id)).toBe(0);
    expect(email.sent).toEqual([]);
  });

  it("refuses a bad body: an empty or too long message, an unknown kind or field, bad context", async () => {
    const email = withEmail();
    const bad: [unknown, string][] = [
      [{ ...VALID, message: "   " }, "Write a message of up to 1,000 characters."],
      [{ ...VALID, message: "x".repeat(1001) }, "Write a message of up to 1,000 characters."],
      [{ ...VALID, kind: "rant" }, "Pick Bug, Idea or Other."],
      [{ ...VALID, contact: "x".repeat(201) }, "Keep your contact to 200 characters."],
      [{ ...VALID, extra: 1 }, "Bad request."],
      [{ ...VALID, page: "https://elsewhere.example/" }, "Bad request."],
      [{ ...VALID, roomCode: "AEIOU" }, "Bad request."],
      [{ ...VALID, dailyDate: "15/12/2026" }, "Bad request."],
      [{ kind: "bug", message: "no context" }, "Bad request."],
    ];
    for (const [body, error] of bad) {
      // A player each: a refused body still counts against the sender's budget.
      const { token, player } = await makePlayer();
      expect(await post(body, { token, env: email.env }), JSON.stringify(body).slice(0, 80)).toEqual({ status: 400, body: { error } });
      expect(await count("feedback", "player_id = ?", player.id)).toBe(0);
    }
    expect(email.sent).toEqual([]);
  });

  it("keeps a 1,000-character message and treats a blank contact as none", async () => {
    const { token, player } = await makePlayer();
    expect((await post({ ...VALID, message: "y".repeat(1000), contact: "  " }, { token, env: withEmail().env })).status).toBe(200);
    expect(await rowsOf(player.id)).toEqual([expect.objectContaining({ message: "y".repeat(1000), contact: null })]);
  });

  it("needs a player token", async () => {
    expect((await post(VALID, { env: withEmail().env })).status).toBe(401);
  });

  it("is refused while writes are paused", async () => {
    const { token, player } = await makePlayer();
    const paused = { ...withEmail().env, MAINTENANCE: "writes" } as Env;
    expect(await post(VALID, { token, env: paused })).toEqual({ status: 503, body: { error: BACK_SOON } });
    expect(await count("feedback", "player_id = ?", player.id)).toBe(0);
  });

  it("outlives the player: deleting the account unlinks the feedback", async () => {
    const { token, player } = await makePlayer();
    await post({ ...VALID, message: `Unlinked ${player.account_id}` }, { token, env: withEmail().env });
    await deleteAccount(db, player);
    expect(await count("feedback", "player_id IS NULL AND message = ?", `Unlinked ${player.account_id}`)).toBe(1);
  });
});

// retry: the limiter counts in fixed windows, so a test that crosses into the next one sees a fresh budget (fresh keys per try).
describe("feedback limits", { retry: 1 }, () => {
  it("limits each account, and not the others on its IP", async () => {
    const ip = freshIp();
    const email = withEmail();
    const [a, b] = [await makePlayer("Ann"), await makePlayer("Bob")];
    for (let i = 0; i < BUDGETS.FEEDBACK_LIMITER.limit; i++) expect((await post(VALID, { token: a.token, ip, env: email.env })).status).toBe(200);
    expect(await post(VALID, { token: a.token, ip, env: email.env })).toEqual({ status: 429, body: { error: "Too many requests. Take a breath and try again in a minute." } });
    expect((await post(VALID, { token: b.token, ip, env: email.env })).status).toBe(200);
    expect(email.sent).toHaveLength(BUDGETS.FEEDBACK_LIMITER.limit + 1);
  });

  it("limits each IP, however many accounts send from it", async () => {
    const ip = freshIp();
    const email = withEmail();
    const perAccount = BUDGETS.FEEDBACK_LIMITER.limit;
    let sent = 0;
    while (sent < BUDGETS.FEEDBACK_IP_LIMITER.limit) {
      const { token } = await makePlayer();
      for (let i = 0; i < perAccount && sent < BUDGETS.FEEDBACK_IP_LIMITER.limit; i++, sent++) expect((await post(VALID, { token, ip, env: email.env })).status).toBe(200);
    }
    const { token } = await makePlayer();
    expect((await post(VALID, { token, ip, env: email.env })).status).toBe(429);
    expect((await post(VALID, { token, ip: freshIp(), env: email.env })).status).toBe(200);
  });
});
