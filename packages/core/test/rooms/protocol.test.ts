import { describe, expect, it } from "vitest";
import { ENTRY_MAX_LENGTH, RoundsSettingsMessage, parseClientMessage } from "../../src";

const accepts = (message: unknown) => RoundsSettingsMessage.safeParse(message).success;
const parse = (message: object) => parseClientMessage(JSON.stringify(message));

describe("the host's settings message", () => {
  it("takes 3 to 10 rounds", () => {
    for (const roundCount of [3, 5, 10]) expect(accepts({ type: "settings", roundCount })).toBe(true);
    for (const roundCount of [2, 11, 4.5, "5", null]) expect(accepts({ type: "settings", roundCount })).toBe(false);
  });

  it("takes a round of 60, 90 or 120 seconds, nothing in between", () => {
    for (const roundMs of [60_000, 90_000, 120_000]) expect(accepts({ type: "settings", roundMs })).toBe(true);
    for (const roundMs of [0, 60, 75_000, 180_000, "90000"]) expect(accepts({ type: "settings", roundMs })).toBe(false);
  });

  it("takes one difficulty level or more, each once", () => {
    for (const levels of [["easy"], ["impossible"], ["easy", "hard"], ["easy", "medium", "hard", "impossible"]]) expect(accepts({ type: "settings", levels }), JSON.stringify(levels)).toBe(true);
    const refused = [[], ["easy", "easy"], ["Easy"], ["extreme"], "easy", { min: 1, max: 3 }, null];
    for (const levels of refused) expect(accepts({ type: "settings", levels }), JSON.stringify(levels)).toBe(false);
  });

  it("keeps the levels in their order, from easy to impossible, however they were sent", () => {
    expect(RoundsSettingsMessage.parse({ type: "settings", levels: ["impossible", "easy", "hard"] })).toEqual({ type: "settings", levels: ["easy", "hard", "impossible"] });
  });

  it("takes any setting alone or together, and no field it doesn't know", () => {
    const all = { type: "settings", roundCount: 7, roundMs: 120_000, levels: ["medium", "hard"] };
    expect(RoundsSettingsMessage.parse(all)).toEqual(all);
    expect(accepts({ type: "settings" })).toBe(true);
    expect(accepts({ type: "settings", roundCount: 7, packs: ["movies"] })).toBe(false);
    expect(accepts({ type: "settings", roundCount: 7, playerId: "p1" })).toBe(false);
    expect(accepts({ type: "settings", letters: { min: 1, max: 3 } })).toBe(false);
  });
});

describe("a client's message", () => {
  const join = { type: "join", token: "0123456789abcdef", name: "Ana" };

  it("is any of the messages the room takes", () => {
    const sent: object[] = [
      join,
      { type: "ping", t: 123 },
      { type: "settings", roundCount: 7 },
      { type: "host", target: "p2" },
      { type: "kick", target: "p2" },
      ...(["pause", "resume", "next", "end", "again", "start"] as const).map((type) => ({ type })),
      { type: "entry", entryId: 3, text: "Breaking Bad" },
      { type: "report", requestId: 4, receipt: "eyJ0ZXh0IjoiQmlnIEJhbmcifQ.c2lnbmF0dXJl" },
    ];
    for (const message of sent) expect(parse(message), JSON.stringify(message)).toEqual(message);
  });

  it("is refused with a field or a type the room doesn't know, or when it isn't JSON", () => {
    expect(parse({ ...join, admin: true })).toBeNull();
    expect(parse({ type: "pause", playerId: "p1" })).toBeNull();
    expect(parse({ type: "settings", roundCount: 2 })).toBeNull();
    expect(parse({ type: "guess", text: "piece of cake" })).toBeNull();
    expect(parseClientMessage("not json")).toBeNull();
  });

  it("is an entry as core's entry schema takes it: trimmed, 1 to ENTRY_MAX_LENGTH characters", () => {
    expect(parse({ type: "entry", entryId: 1, text: "  Big Bang " })).toEqual({ type: "entry", entryId: 1, text: "Big Bang" });
    expect(parse({ type: "entry", entryId: 1, text: "x".repeat(ENTRY_MAX_LENGTH) })).not.toBeNull();
    expect(parse({ type: "entry", entryId: 1, text: "x".repeat(ENTRY_MAX_LENGTH + 1) })).toBeNull();
    expect(parse({ type: "entry", entryId: 1, text: "   " })).toBeNull();
    expect(parse({ type: "entry", entryId: -1, text: "Big Bang" })).toBeNull();
    expect(parse({ type: "entry", text: "Big Bang" })).toBeNull();
  });

  it("is a report that carries only its number and an entry's receipt", () => {
    expect(parse({ type: "report", requestId: 1, receipt: "" })).toBeNull();
    expect(parse({ type: "report", receipt: "eyJ0ZXh0IjoiQmlnIEJhbmcifQ.c2lnbmF0dXJl" })).toBeNull();
    expect(parse({ type: "report", requestId: -1, receipt: "eyJ0ZXh0IjoiQmlnIEJhbmcifQ.c2lnbmF0dXJl" })).toBeNull();
    expect(parse({ type: "report", requestId: 1, kind: "should_count", text: "Big Bang" })).toBeNull();
  });

  it("is a join that carries no avatar: the server knows the player's photo", () => {
    expect(parse({ ...join, avatar: "🦊" })).toBeNull();
  });
});
