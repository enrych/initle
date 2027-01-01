// @vitest-environment happy-dom
// The card on the Daily's reveal that asks to turn reminders on: once per device whatever the answer, never while
// reminders are on or blocked, and on an iPhone outside the Home Screen the steps to add Initle there instead of a button.
import { ReminderCardEvent } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReminderCard } from "../src/features/notifications/ReminderCard";
import type { PushState } from "../src/features/notifications/push";
import { enablePush } from "../src/features/notifications/push";
import { callWithBody } from "../src/shared/api/http";
import { toast } from "../src/shared/ui/Toasts";

const push = vi.hoisted(() => ({ state: "off" as PushState }));

vi.mock("../src/features/notifications/push", () => ({
  usePushState: () => push.state,
  pushState: () => push.state,
  enablePush: vi.fn(),
  useNotifyPrompt: () => ({ show: false, dismiss: () => {} }),
}));
vi.mock("../src/shared/api/http", () => ({ callWithBody: vi.fn() }));
vi.mock("../src/shared/ui/Toasts", () => ({ toast: vi.fn() }));

const IPHONE_SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA = navigator.userAgent;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  push.state = "off";
  vi.mocked(enablePush).mockReset();
  vi.mocked(callWithBody).mockReset().mockResolvedValue({ ok: true });
  vi.mocked(toast).mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Object.defineProperty(navigator, "userAgent", { value: DESKTOP_UA, configurable: true });
});

const showCard = () => act(async () => root.render(<ReminderCard />));
const hideCard = () => act(async () => root.render(<></>));
const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name);
const click = (name: string) => act(async () => button(name)!.click());
/** The analytics events the card sent, in order. */
const reported = () => vi.mocked(callWithBody).mock.calls.map(([path, , body]) => ({ path, body }));

describe("the reminders card after a Daily", () => {
  it("shows once on a device whose reminders are off, asking in the words of reminders", async () => {
    await showCard();
    expect(container.textContent).toContain("Keep your streak going");
    expect(container.textContent).toContain("Get a reminder before the day ends");
    expect(button("Turn on reminders")).toBeDefined();
    expect(button("Not now")).toBeDefined();
    expect(container.textContent).not.toMatch(/notification/i);
    expect(reported()).toEqual([{ path: "/api/reminder-card", body: { event: ReminderCardEvent.SHOWN } }]);

    await hideCard();
    await showCard();
    expect(container.textContent).toBe("");
    expect(reported()).toHaveLength(1);
  });

  it.each<PushState>(["on", "blocked", "unsupported"])("never shows while reminders are %s", async (state) => {
    push.state = state;
    await showCard();
    expect(container.textContent).toBe("");
    expect(reported()).toEqual([]);
  });

  it("Not now hides it for good", async () => {
    await showCard();
    await click("Not now");
    expect(container.textContent).toBe("");
    expect(reported().map((r) => r.body)).toEqual([{ event: ReminderCardEvent.SHOWN }, { event: ReminderCardEvent.NOT_NOW }]);

    await hideCard();
    await showCard();
    expect(container.textContent).toBe("");
  });

  it("Turn on reminders turns them on through the usual flow, says so, and the card goes", async () => {
    vi.mocked(enablePush).mockImplementation(async () => {
      push.state = "on";
      return true;
    });
    await showCard();
    await click("Turn on reminders");
    expect(enablePush).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith("Reminders on", "good");
    expect(container.textContent).toBe("");
    expect(reported().map((r) => r.body)).toEqual([{ event: ReminderCardEvent.SHOWN }, { event: ReminderCardEvent.TURNED_ON }]);
  });

  it("on an iPhone outside the Home Screen, shows how to add Initle there instead of a button that can't work", async () => {
    Object.defineProperty(navigator, "userAgent", { value: IPHONE_SAFARI_UA, configurable: true });
    push.state = "needs-install";
    await showCard();
    expect(container.textContent).toContain("Add Initle to your Home Screen to get reminders");
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Open Initle in Safari.",
      "Tap the Share button (the square with an arrow).",
      'Tap "Add to Home Screen", then "Add".',
    ]);
    expect(button("Turn on reminders")).toBeUndefined();
    await click("Not now");
    expect(container.textContent).toBe("");
  });
});
