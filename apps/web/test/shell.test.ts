import { friendInvitePath } from "@initle/core/client";
import { describe, expect, it, vi } from "vitest";
import { createExternalStore } from "../src/shared/storage/external-store";
import { roomPath } from "../src/shared/routing/routes";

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

describe("routes", () => {
  it("fills the code into page paths", () => {
    expect(roomPath("BCDF")).toBe("/r/BCDF");
    expect(friendInvitePath("ABC123")).toBe("/f/ABC123");
  });
});
