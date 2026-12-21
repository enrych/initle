import { describe, expect, it } from "vitest";
import { AVATARS, CONFIG, DailyGuessBody, RACE, SoloGiveUpBody, SoloGuessBody, SoloNextBody, TIMER_LIMITS, parseClientMessage } from "../src";

const parse = (message: object) => parseClientMessage(JSON.stringify(message));

describe("ClientMessage", () => {
  it("accepts every message the web client sends", () => {
    const sent: object[] = [
      { type: "join", token: "0123456789abcdef", name: "Ana", avatar: AVATARS[0] },
      { type: "ping", t: 123 },
      { type: "settings", packs: ["idioms", "movies"] },
      { type: "settings", crack: false },
      { type: "settings", mode: "race" },
      { type: "settings", raceMs: RACE.DURATIONS[0] },
      { type: "settings", speed: "untimed" },
      { type: "settings", timers: { stageMs: TIMER_LIMITS.stageMs[0] } },
      { type: "settings", timers: { voteMs: TIMER_LIMITS.voteMs[1] } },
      { type: "settings", rounds: CONFIG.ROUNDS_MIN },
      { type: "settings", rounds: CONFIG.ROUNDS_MAX },
      { type: "settings", family: true },
      { type: "guess", text: "piece of cake" },
      { type: "fake", text: "pizza or crumble" },
      { type: "vote", option: "o3" },
      { type: "react", emoji: "🔥" },
      { type: "hide", target: "o1" },
      { type: "host", target: "p2" },
      { type: "kick", target: "p2" },
      { type: "race", index: 3, guess: "cake" },
      { type: "race", index: 3, reveal: true },
      { type: "race", index: 3, skip: true },
      ...(["pause", "resume", "next", "end", "start", "skip", "again"] as const).map((type) => ({ type })),
    ];
    for (const message of sent) expect(parse(message), JSON.stringify(message)).not.toBeNull();
  });

  it("rejects unknown fields", () => {
    expect(parse({ type: "join", token: "0123456789abcdef", name: "Ana", avatar: AVATARS[0], admin: true })).toBeNull();
    expect(parse({ type: "settings", rounds: 5, extra: 1 })).toBeNull();
    expect(parse({ type: "settings", timers: { stageMs: 10_000, extraMs: 1 } })).toBeNull();
    expect(parse({ type: "pause", playerId: "p1" })).toBeNull();
    expect(parse({ type: "race", index: 0, skip: true, points: 900 })).toBeNull();
  });

  it("rejects an avatar that isn't one of ours", () => {
    expect(parse({ type: "join", token: "0123456789abcdef", name: "Ana", avatar: "💩" })).toBeNull();
  });

  it("rejects rounds, timers and race lengths outside what the host can pick", () => {
    expect(parse({ type: "settings", rounds: CONFIG.ROUNDS_MIN - 1 })).toBeNull();
    expect(parse({ type: "settings", rounds: CONFIG.ROUNDS_MAX + 1 })).toBeNull();
    expect(parse({ type: "settings", timers: { stageMs: TIMER_LIMITS.stageMs[0] - 1 } })).toBeNull();
    expect(parse({ type: "settings", timers: { voteMs: TIMER_LIMITS.voteMs[1] + 1 } })).toBeNull();
    expect(parse({ type: "settings", raceMs: 5_000 })).toBeNull();
    // Writing fakes is never timed: there is no writing timer to set.
    expect(parse({ type: "settings", timers: { writeMs: 30_000 } })).toBeNull();
  });
});

describe("HTTP bodies", () => {
  it("accept what the web client sends", () => {
    expect(DailyGuessBody.safeParse({ day: 5, guess: "cake", progress: null, made: 0 }).success).toBe(true);
    expect(SoloNextBody.safeParse({ packs: ["idioms"] }).success).toBe(true);
    expect(SoloGuessBody.safeParse({ id: "idioms-1", guess: "", progress: "x.y", reveal: true }).success).toBe(true);
    expect(SoloGiveUpBody.safeParse({ id: "idioms-1", progress: null }).success).toBe(true);
  });

  it("reject unknown fields", () => {
    expect(DailyGuessBody.safeParse({ day: 5, guess: "cake", progress: null, made: 0, points: 500 }).success).toBe(false);
    expect(SoloNextBody.safeParse({ packs: ["idioms"], all: true }).success).toBe(false);
    expect(SoloGuessBody.safeParse({ id: "idioms-1", guess: "cake", progress: null, solved: true }).success).toBe(false);
    expect(SoloGiveUpBody.safeParse({ id: "idioms-1", progress: null, x: 1 }).success).toBe(false);
    // Sent by clients from before signed progress; the server only ever trusted `progress`.
    expect(DailyGuessBody.safeParse({ day: 5, guess: "cake", progress: null, locked: [0], stage: 2 }).success).toBe(false);
    expect(SoloGuessBody.safeParse({ id: "idioms-1", guess: "cake", progress: null, locked: [0] }).success).toBe(false);
    expect(SoloGiveUpBody.safeParse({ id: "idioms-1", progress: null, locked: [0] }).success).toBe(false);
  });
});
