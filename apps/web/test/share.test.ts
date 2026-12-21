import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { friendUrl } from "../src/features/friends/social";
import { dailyShareText, inviteUrl, shareImage } from "../src/shared/share/share";
import { stubBrowser } from "./browser";

describe("dailyShareText", () => {
  it("shows one square per stage up to the solve", () => expect(dailyShareText(12, 2, 5)).toBe("Initle #12 · 3/5\n🟧🟧🟩⬛⬛"));
  it("shows a miss as X and red squares", () => expect(dailyShareText(12, null, 5)).toBe("Initle #12 · X/5\n🟥🟥🟥🟥🟥"));
  it("adds the streak only above one day", () => {
    expect(dailyShareText(3, 0, 5, 1)).toBe("Initle #3 · 1/5\n🟩⬛⬛⬛⬛");
    expect(dailyShareText(3, 0, 5, 4)).toBe("Initle #3 · 1/5 · 🔥4\n🟩⬛⬛⬛⬛");
  });
});

describe("links", () => {
  beforeEach(() => stubBrowser("https://initle.test"));
  it("builds room and friend links on this origin", () => {
    expect(inviteUrl("BCDF")).toBe("https://initle.test/r/BCDF");
    expect(friendUrl("ABC123")).toBe("https://initle.test/f/ABC123");
  });
});

describe("shareImage", () => {
  const blob = new Blob(["png"], { type: "image/png" });
  let clicked = 0;
  beforeEach(() => {
    stubBrowser();
    clicked = 0;
    vi.stubGlobal("document", { createElement: () => ({ click: () => clicked++ }) });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:card", revokeObjectURL: () => {} }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const shareSheet = (share: () => Promise<void>) => vi.stubGlobal("navigator", { canShare: () => true, share });

  it("shares through the share sheet when it takes files", async () => {
    shareSheet(async () => {});
    expect(await shareImage(blob, "card.png", "hi")).toBe("shared");
    expect(clicked).toBe(0);
  });
  it("downloads nothing when the player closes the share sheet", async () => {
    shareSheet(() => Promise.reject(new DOMException("closed", "AbortError")));
    expect(await shareImage(blob, "card.png", "hi")).toBe("cancelled");
    expect(clicked).toBe(0);
  });
  it("downloads the card when sharing fails", async () => {
    shareSheet(() => Promise.reject(new DOMException("no", "NotAllowedError")));
    expect(await shareImage(blob, "card.png", "hi")).toBe("downloaded");
    expect(clicked).toBe(1);
  });
});
