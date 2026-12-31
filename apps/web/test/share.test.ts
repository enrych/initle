import { beforeEach, describe, expect, it } from "vitest";
import { friendUrl } from "../src/features/friends/social";
import { inviteUrl } from "../src/shared/share/share";
import { stubBrowser } from "./browser";

describe("links", () => {
  beforeEach(() => stubBrowser("https://initle.test"));
  it("builds room and friend links on this origin", () => {
    expect(inviteUrl("BCDF")).toBe("https://initle.test/r/BCDF");
    expect(friendUrl("ABC123")).toBe("https://initle.test/f/ABC123");
  });
});
