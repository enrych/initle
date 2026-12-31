// In-app feedback (#141, #263): POST /api/feedback emails each submission to the owner while the player waits; nothing is stored.
import { FEEDBACK_NOT_SENT, type FeedbackRequest } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { BACK_SOON } from "../src/platform/maintenance";
import { BUDGETS } from "../src/platform/rate-limits";
import { count, makePlayer } from "./helpers";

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

const feedbackRows = () => count("feedback");
/** Everything logged to console.error during a test, as one text. */
const loggedText = (logged: { mock: { calls: unknown[][] } }) => logged.mock.calls.map((args) => args.map(String).join(" ")).join("\n");

afterEach(() => vi.restoreAllMocks());

describe("POST /api/feedback", () => {
  it("emails the feedback with its context to the owner, and keeps no row of it", async () => {
    const { token } = await makePlayer("Fia");
    const email = withEmail();
    const rowsBefore = await feedbackRows();
    const res = await post({ ...VALID, contact: "  fia@example.com  " }, { token, env: email.env });

    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(email.sent).toHaveLength(1);
    const [sent] = email.sent;
    expect(sent).toMatchObject({ to: OWNER, from: { email: env.FEEDBACK_FROM }, replyTo: "fia@example.com" });
    expect(sent!.subject).toBe("Initle bug: The timer froze in round 3.");
    for (const part of ["The timer froze in round 3.", "Contact: fia@example.com", "Page: /r/BCDF", "App version: abc123def456", "Device: iOS, Safari", "Room: BCDF"]) expect(sent!.text).toContain(part);
    expect(await feedbackRows()).toBe(rowsBefore);
  });

  it("answers 502 when the email fails, logging why but never the message or the contact", async () => {
    const { token } = await makePlayer();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ ...VALID, contact: "fia@example.com" }, { token, env: withEmail({ fails: true }).env });

    expect(res).toEqual({ status: 502, body: { error: FEEDBACK_NOT_SENT } });
    const text = loggedText(logged);
    expect(text).toContain("Emailing feedback failed");
    expect(text).toContain("Recipient is not verified");
    for (const part of [VALID.message, "fia@example.com"]) expect(text).not.toContain(part);
  });

  it("answers 502 when no recipient is set", async () => {
    const { token } = await makePlayer();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const email = withEmail({ to: null });
    expect(await post(VALID, { token, env: email.env })).toEqual({ status: 502, body: { error: FEEDBACK_NOT_SENT } });
    expect(email.sent).toEqual([]);
    expect(loggedText(logged)).toContain("FEEDBACK_TO is not set");
  });

  it("has no reply address for a contact that isn't an email, and carries a Daily's date", async () => {
    const { token } = await makePlayer();
    const email = withEmail();
    const daily = { kind: "other", message: "Loved today's one", contact: "@fia on Discord", page: "/daily", appVersion: "abc", dailyDate: "2026-12-15" };
    expect((await post(daily, { token, env: email.env })).status).toBe(200);
    const [sent] = email.sent;
    expect(sent!.replyTo).toBeUndefined();
    expect(sent!.text).toContain("Contact: @fia on Discord");
    expect(sent!.text).toContain("Daily: 2026-12-15");
    expect(sent!.text).not.toContain("Room:");
  });

  it("drops a submission whose honeypot is filled, answering as if it were sent", async () => {
    const { token } = await makePlayer();
    const email = withEmail();
    expect(await post({ ...VALID, website: "https://spam.example" }, { token, env: email.env })).toEqual({ status: 200, body: { ok: true } });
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
      const { token } = await makePlayer();
      expect(await post(body, { token, env: email.env }), JSON.stringify(body).slice(0, 80)).toEqual({ status: 400, body: { error } });
    }
    expect(email.sent).toEqual([]);
  });

  it("sends a 1,000-character message and treats a blank contact as none", async () => {
    const { token } = await makePlayer();
    const email = withEmail();
    expect((await post({ ...VALID, message: "y".repeat(1000), contact: "  " }, { token, env: email.env })).status).toBe(200);
    const [sent] = email.sent;
    expect(sent!.text).toContain("y".repeat(1000));
    expect(sent!.text).toContain("Contact: none given");
  });

  it("needs a player token", async () => {
    expect((await post(VALID, { env: withEmail().env })).status).toBe(401);
  });

  it("is refused while writes are paused", async () => {
    const { token } = await makePlayer();
    const email = withEmail();
    const paused = { ...email.env, MAINTENANCE: "writes" } as Env;
    expect(await post(VALID, { token, env: paused })).toEqual({ status: 503, body: { error: BACK_SOON } });
    expect(email.sent).toEqual([]);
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
