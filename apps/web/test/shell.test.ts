import { describe, expect, it, vi } from "vitest";
import { createExternalStore } from "../src/shared/storage/external-store";
import { withQuery } from "../src/shared/api/http";
import { friendInvitePath, roomPath } from "../src/shared/routing/routes";

describe("createExternalStore", () => {
  it("tells subscribers when the value is replaced or notified, until they unsubscribe", () => {
    const store = createExternalStore(1);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.set(2);
    store.notify();
    expect(store.get()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    store.set(3);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("withQuery", () => {
  it("adds only the parameters that have a value", () => {
    expect(withQuery("/api/friends", { day: undefined })).toBe("/api/friends");
    expect(withQuery("/api/friends", { day: 7 })).toBe("/api/friends?day=7");
  });
});

describe("routes", () => {
  it("fills the code into page paths", () => {
    expect(roomPath("BCDF")).toBe("/r/BCDF");
    expect(friendInvitePath("ABC123")).toBe("/f/ABC123");
  });
});
