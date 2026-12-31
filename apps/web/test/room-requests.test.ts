import type { ClientMessage } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPLY_TIMEOUT_MS, createEntryRequests, createReportRequests } from "../src/features/room/room-requests";

const PLANT = { entityId: 2, label: "Robert Plant", alias: "Robert Plant", entityClass: "person" };

/** Entries over a socket that is open, recording what was sent on it. */
function overOpenSocket() {
  const sent: ClientMessage[] = [];
  const requests = createEntryRequests();
  const check = (text: string) => requests.check(text, (message) => (sent.push(message), true));
  return { requests, sent, check };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("an entry sent over the room socket", () => {
  it("is numbered, and settled by the reply with its number, whatever order replies come in", async () => {
    const { requests, sent, check } = overOpenSocket();
    const first = check("Robert Plant");
    const second = check("red panda");
    expect(sent).toEqual([
      { type: "entry", entryId: 1, text: "Robert Plant" },
      { type: "entry", entryId: 2, text: "red panda" },
    ]);
    requests.settle({ type: "entry-result", entryId: 2, result: { result: "not_counted", receipt: "r2" } });
    requests.settle({ type: "entry-result", entryId: 1, result: { result: "accepted", receipt: "r1", ...PLANT } });
    await expect(first).resolves.toEqual({ result: "accepted", receipt: "r1", ...PLANT });
    await expect(second).resolves.toEqual({ result: "not_counted", receipt: "r2" });
  });

  it("fails with the server's message when it was refused", async () => {
    const { requests, check } = overOpenSocket();
    const entry = check("Robert Plant");
    requests.settle({ type: "entry-refused", entryId: 1, code: "RATE_LIMITED", message: "Slow down." });
    await expect(entry).rejects.toThrow("Slow down.");
  });

  it("fails at once when the socket isn't open", async () => {
    const requests = createEntryRequests();
    await expect(requests.check("Robert Plant", () => false)).rejects.toThrow("Not connected. Try again in a moment.");
  });

  it("fails when no reply comes in time, or the connection drops; a late reply is dropped", async () => {
    const { requests, check } = overOpenSocket();
    const unanswered = check("Robert Plant");
    const dropped = check("red panda");
    requests.failAll();
    await expect(dropped).rejects.toThrow("Couldn't check that. Try again.");
    const late = check("Ricky Ponting");
    vi.advanceTimersByTime(REPLY_TIMEOUT_MS);
    await expect(late).rejects.toThrow("Couldn't check that. Try again.");
    requests.settle({ type: "entry-result", entryId: 1, result: { result: "accepted", receipt: "r1", ...PLANT } });
    await expect(unanswered).rejects.toThrow("Couldn't check that. Try again.");
  });
});

describe("a report sent over the room socket", () => {
  /** Reports over a socket that is open, recording what was sent on it. */
  function reportsOverOpenSocket() {
    const sent: ClientMessage[] = [];
    const requests = createReportRequests();
    const report = (receipt: string) => requests.report(receipt, (message) => (sent.push(message), true));
    return { requests, sent, report };
  }

  it("is numbered, and settled by the reply with its number: accepted, or refused with the server's message", async () => {
    const { requests, sent, report } = reportsOverOpenSocket();
    const first = report("r1");
    const second = report("r2");
    expect(sent).toEqual([
      { type: "report", requestId: 1, receipt: "r1" },
      { type: "report", requestId: 2, receipt: "r2" },
    ]);
    requests.settle({ type: "report-refused", requestId: 2, code: "INVALID_RECEIPT", message: "That entry can't be reported here." });
    requests.settle({ type: "report-accepted", requestId: 1 });
    await expect(first).resolves.toBeUndefined();
    await expect(second).rejects.toThrow("That entry can't be reported here.");
  });

  it("fails at once when the socket isn't open, and when no reply comes in time or the connection drops", async () => {
    const { requests, report } = reportsOverOpenSocket();
    await expect(createReportRequests().report("r1", () => false)).rejects.toThrow("Not connected. Try again in a moment.");
    const dropped = report("r1");
    requests.failAll();
    await expect(dropped).rejects.toThrow("Couldn't send that report. Try again.");
    const unanswered = report("r2");
    vi.advanceTimersByTime(REPLY_TIMEOUT_MS);
    await expect(unanswered).rejects.toThrow("Couldn't send that report. Try again.");
  });
});
