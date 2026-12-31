// A player's entries and reports over the room socket: each is numbered, and its reply (found by that number) settles
// it. A reply can be lost with the connection, so a request that waits too long fails and can be sent again.
import { type ClientMessage, ENTRY_NOT_CHECKED, type EntryResult, type ServerMessage } from "@initle/core/client";
import { REPORT_NOT_SENT } from "../../shared/play/RevealLists";

/** Longer than the server takes to check an entry and give up on it. */
export const REPLY_TIMEOUT_MS = 10_000;

/** What a player is told when the room socket isn't open: nothing was sent. */
export const NOT_CONNECTED = "Not connected. Try again in a moment.";

/** Sends a message on the room socket; false when it isn't open. */
type Send = (message: ClientMessage) => boolean;

export type EntryReply = Extract<ServerMessage, { type: "entry-result" | "entry-refused" }>;
export type ReportReply = Extract<ServerMessage, { type: "report-accepted" | "report-refused" }>;

export type EntryRequests = {
  /** Sends `text`; resolves with what became of it. */
  check(text: string, send: Send): Promise<EntryResult>;
  /** The server's reply to an entry; one for an entry no longer waiting is dropped. */
  settle(reply: EntryReply): void;
  /** The connection dropped: no entry sent on it will be answered. */
  failAll(): void;
};

export type ReportRequests = {
  /** Sends the report on the entry `receipt` names; resolves once the room has queued it. */
  report(receipt: string, send: Send): Promise<void>;
  /** The server's reply to a report; one for a report no longer waiting is dropped. */
  settle(reply: ReportReply): void;
  /** The connection dropped: no report sent on it will be answered. */
  failAll(): void;
};

export function createEntryRequests(): EntryRequests {
  const requests = createRequests<EntryResult>(ENTRY_NOT_CHECKED);
  return {
    check: (text, send) => requests.send((entryId) => ({ type: "entry", entryId, text }), send),
    settle(reply) {
      if (reply.type === "entry-refused") requests.fail(reply.entryId, reply.message);
      else requests.resolve(reply.entryId, reply.result);
    },
    failAll: requests.failAll,
  };
}

export function createReportRequests(): ReportRequests {
  const requests = createRequests<void>(REPORT_NOT_SENT);
  return {
    report: (receipt, send) => requests.send((requestId) => ({ type: "report", requestId, receipt }), send),
    settle(reply) {
      if (reply.type === "report-refused") requests.fail(reply.requestId, reply.message);
      else requests.resolve(reply.requestId, undefined);
    },
    failAll: requests.failAll,
  };
}

type Waiting<Result> = { resolve: (result: Result) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Numbered requests waiting for their reply; `unanswered`: what one that gets none fails with. */
function createRequests<Result>(unanswered: string) {
  const waiting = new Map<number, Waiting<Result>>();
  let lastRequestId = 0;

  const take = (requestId: number) => {
    const request = waiting.get(requestId);
    if (!request) return null;
    waiting.delete(requestId);
    clearTimeout(request.timer);
    return request;
  };
  const fail = (requestId: number, message: string) => take(requestId)?.reject(new Error(message));

  return {
    send(messageOf: (requestId: number) => ClientMessage, send: Send): Promise<Result> {
      const requestId = ++lastRequestId;
      if (!send(messageOf(requestId))) return Promise.reject(new Error(NOT_CONNECTED));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(requestId, unanswered), REPLY_TIMEOUT_MS);
        waiting.set(requestId, { resolve, reject, timer });
      });
    },
    resolve: (requestId: number, result: Result) => take(requestId)?.resolve(result),
    fail,
    failAll() {
      for (const requestId of [...waiting.keys()]) fail(requestId, unanswered);
    },
  };
}
