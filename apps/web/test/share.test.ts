import { beforeEach, describe, expect, it } from "vitest";
import { friendUrl } from "../src/lib/social";
import { dailyShareText, inviteUrl } from "../src/lib/share";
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
