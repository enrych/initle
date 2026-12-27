// A player's entries over the room socket: each is numbered, and its reply (found by that number) settles it. A reply
// can be lost with the connection, so an entry that waits too long fails and can be sent again.
import { type ClientMessage, ENTRY_NOT_CHECKED, type EntryResult, type ServerMessage } from "@initle/core/client";

/** Longer than the server takes to check an entry and give up on it. */
export const ENTRY_REPLY_TIMEOUT_MS = 10_000;

/** What a player is told when the room socket isn't open: nothing was sent. */
export const NOT_CONNECTED = "Not connected. Try again in a moment.";

export type EntryReply = Extract<ServerMessage, { type: "entry-result" | "entry-refused" }>;

export type EntryRequests = {
  /** Sends `text` with `send` (false: the socket isn't open); resolves with what became of it. */
  check(text: string, send: (message: ClientMessage) => boolean): Promise<EntryResult>;
  /** The server's reply to an entry; one for an entry no longer waiting is dropped. */
  settle(reply: EntryReply): void;
  /** The connection dropped: no entry sent on it will be answered. */
  failAll(): void;
};

type Waiting = { resolve: (result: EntryResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export function createEntryRequests(): EntryRequests {
  const waiting = new Map<number, Waiting>();
  let lastEntryId = 0;

  const fail = (entryId: number, message: string) => {
    const entry = waiting.get(entryId);
    if (!entry) return;
    waiting.delete(entryId);
    clearTimeout(entry.timer);
    entry.reject(new Error(message));
  };

  return {
    check(text, send) {
      const entryId = ++lastEntryId;
      if (!send({ type: "entry", entryId, text })) return Promise.reject(new Error(NOT_CONNECTED));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(entryId, ENTRY_NOT_CHECKED), ENTRY_REPLY_TIMEOUT_MS);
        waiting.set(entryId, { resolve, reject, timer });
      });
    },
    settle(reply) {
      if (reply.type === "entry-refused") return fail(reply.entryId, reply.message);
      const entry = waiting.get(reply.entryId);
      if (!entry) return;
      waiting.delete(reply.entryId);
      clearTimeout(entry.timer);
      entry.resolve(reply.result);
    },
    failAll() {
      for (const entryId of [...waiting.keys()]) fail(entryId, ENTRY_NOT_CHECKED);
    },
  };
}
