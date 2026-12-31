// @vitest-environment happy-dom
import type { ClientMessage } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPLY_TIMEOUT_MS, createReportRequests } from "../src/features/room/room-requests";
import { RevealLists } from "../src/shared/play/RevealLists";
import { toast } from "../src/shared/ui/Toasts";

// What the player is told, without the toasts' animations.
vi.mock("../src/shared/ui/Toasts", () => ({ toast: vi.fn() }));

const FOUND = { entityId: 2, alias: "Robert Plant", entityClass: "person", receipt: "r-plant" };

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.mocked(toast).mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

/** A room's reveal, its reports sent over an open socket: what was sent, and the room's requests to settle them. */
function showReveal() {
  const sent: Extract<ClientMessage, { type: "report" }>[] = [];
  const requests = createReportRequests();
  const reportEntry = (receipt: string) => requests.report(receipt, (message) => (sent.push(message as (typeof sent)[number]), true));
  act(() => root.render(<RevealLists found={[FOUND]} notCounted={[]} missed={[]} onReport={reportEntry} />));
  openDetails();
  return { sent, requests };
}

/** The name's report button, in its details: the name's chip opens them. */
const reportButton = () => container.querySelector<HTMLButtonElement>("li button:not([aria-expanded])")!;
const openDetails = () => act(() => container.querySelector<HTMLButtonElement>("li button[aria-expanded]")!.click());
const toasts = () => vi.mocked(toast).mock.calls.map(([text]) => text);
const clickReport = () => act(() => reportButton().click());
const settled = (settle: () => void) => act(async () => settle());

describe("a report from a room's reveal", () => {
  it("shows Reported only once the room has accepted it", async () => {
    const { sent, requests } = showReveal();
    clickReport();
    expect(sent).toEqual([{ type: "report", requestId: 1, receipt: FOUND.receipt }]);
    expect(reportButton().textContent).toBe("Shouldn't count");
    expect(reportButton().disabled).toBe(true);
    await settled(() => requests.settle({ type: "report-accepted", requestId: 1 }));
    expect(reportButton().textContent).toBe("Reported");
    expect(reportButton().disabled).toBe(true);
  });

  it("shows the room's reason when it refused it, and lets the player try again", async () => {
    const { requests } = showReveal();
    clickReport();
    await settled(() => requests.settle({ type: "report-refused", requestId: 1, code: "RATE_LIMITED", message: "Slow down." }));
    expect(toasts()).toEqual(["Slow down."]);
    expect(reportButton().textContent).toBe("Shouldn't count");
    expect(reportButton().disabled).toBe(false);
  });

  it("gives up when no reply comes in time, or the connection drops", async () => {
    const { requests } = showReveal();
    clickReport();
    await settled(() => vi.advanceTimersByTime(REPLY_TIMEOUT_MS));
    expect(reportButton().textContent).toBe("Shouldn't count");
    clickReport();
    await settled(() => requests.failAll());
    expect(toasts()).toEqual(["Couldn't send that report. Try again.", "Couldn't send that report. Try again."]);
    expect(reportButton().disabled).toBe(false);
  });
});
