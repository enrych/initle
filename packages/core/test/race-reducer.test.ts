import { describe, expect, it } from "vitest";
import { CONFIG, RACE, type Item, raceItem, reduce, toView } from "../src";
import { PUZZLES, lobby, packItems } from "./harness";

const PACKS = ["idioms", "movies"];
const item = (sim: ReturnType<typeof lobby>, index: number) => sim.content.get(raceItem(sim.s.race!.pool, sim.s.race!.seed, index))!;

/** Three players, Race mode, past the intro. */
function racing(settings: Parameters<typeof lobby>[0] = {}) {
  const sim = lobby({ mode: "race", packs: PACKS, ...settings });
  const r = sim.act({ type: "start", playerId: "p1", items: packItems(sim.s.settings.packs), seed: 42 });
  expect(r.error).toBeUndefined();
  expect(sim.s.phase).toBe("intro");
  sim.next();
  expect(sim.s.phase).toBe("race");
  return sim;
}

const view = (sim: ReturnType<typeof lobby>, me: string) => toView(sim.s, me, sim.t);
const run = (sim: ReturnType<typeof lobby>, id: string) => sim.s.race!.runs[id]!;

describe("race mode", () => {
  it("everyone gets the same puzzle sequence", () => {
    const sim = racing();
    expect(view(sim, "p1").race!.puzzle!.board).toEqual(view(sim, "p2").race!.puzzle!.board);
    sim.act({ type: "race", playerId: "p1", index: 0, skip: true });
    expect(view(sim, "p1").race!.puzzle!.index).toBe(1);
    expect(view(sim, "p2").race!.puzzle!.index).toBe(0);
    expect(view(sim, "p1").race!.last).toEqual({ answer: item(sim, 0).text, solved: false, points: 0 });
  });

  it("solve scores by stage; stale index is ignored", () => {
    const sim = racing();
    sim.act({ type: "race", playerId: "p1", index: 0, guess: item(sim, 0).text });
    expect(run(sim, "p1")).toMatchObject({ idx: 1, stage: 0, solved: 1, points: 500 });
    expect(view(sim, "p1").race!.last).toEqual({ answer: item(sim, 0).text, solved: true, points: 500 });
    const before = sim.s;
    sim.act({ type: "race", playerId: "p1", index: 0, guess: item(sim, 0).text });
    expect(sim.s.race).toEqual(before.race);
  });

  it("reveal advances the stage; wrong guess at last stage ends the puzzle with the answer", () => {
    const sim = racing();
    for (let i = 0; i < CONFIG.STAGES - 1; i++) sim.act({ type: "race", playerId: "p2", index: 0, reveal: true });
    expect(run(sim, "p2")).toMatchObject({ idx: 0, stage: CONFIG.STAGES - 1 });
    expect(view(sim, "p2").race!.puzzle!.hint).toBe(item(sim, 0).hint);
    sim.act({ type: "race", playerId: "p2", index: 0, guess: "zzqx qqzx" });
    expect(run(sim, "p2")).toMatchObject({ idx: 1, stage: 0, solved: 0, points: 0, locked: [] });
    expect(view(sim, "p2").race!.last).toEqual({ answer: item(sim, 0).text, solved: false, points: 0 });
  });

  it("time's up ranks by solved then points; equal shares a place", () => {
    const sim = racing();
    sim.act({ type: "race", playerId: "p1", index: 0, guess: item(sim, 0).text });
    sim.act({ type: "race", playerId: "p2", index: 0, guess: item(sim, 0).text });
    sim.act({ type: "race", playerId: "p3", index: 0, reveal: true });
    sim.act({ type: "race", playerId: "p3", index: 0, guess: item(sim, 0).text });
    // A guess inside the grace period still counts.
    sim.t = sim.s.race!.endsAt + RACE.GRACE_MS - 1;
    sim.act({ type: "race", playerId: "p3", index: 1, guess: item(sim, 1).text });
    sim.next();
    expect(sim.s.phase).toBe("final");
    expect(sim.s.players.p3!.score).toBe(900);
    const v = view(sim, "p1");
    expect(v.race!.scores.map((s) => [s.id, s.solved, s.rank])).toEqual([["p3", 2, 1], ["p1", 1, 2], ["p2", 1, 2]]);
    expect(v.standings!.map((s) => [s.id, s.rank])).toEqual([["p3", 1], ["p1", 2], ["p2", 2]]);
    // Awards count Classic rounds: none after a race.
    expect(v.awards).toBeNull();
    expect(sim.act({ type: "race", playerId: "p1", index: 1, guess: "x" }).error?.code).toBe("BAD_PHASE");
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.s.phase).toBe("lobby");
    expect(sim.s.race).toBeNull();
  });

  it("guesses after the grace period are refused", () => {
    const sim = racing();
    sim.t = sim.s.race!.endsAt + RACE.GRACE_MS + 1;
    expect(sim.act({ type: "race", playerId: "p1", index: 0, guess: item(sim, 0).text }).error?.code).toBe("BAD_PHASE");
  });

  it("no auto-pause when everyone leaves; reconnect resumes the run", () => {
    const sim = racing();
    sim.act({ type: "race", playerId: "p1", index: 0, skip: true });
    const endsAt = sim.s.race!.endsAt;
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    sim.wait(10_000);
    expect(sim.s.phase).toBe("race");
    expect(sim.s.paused).toBeNull();
    expect(sim.s.race!.endsAt).toBe(endsAt);
    sim.act({ type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", avatar: "🦊" });
    expect(view(sim, "p1").race!.puzzle!.index).toBe(1);
  });

  it("a player joining mid-race sits out", () => {
    const sim = racing();
    sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", avatar: "🦊" });
    const v = view(sim, "p4");
    expect(v.race!.sittingOut).toBe(true);
    expect(v.race!.puzzle).toBeNull();
    expect(view(sim, "p1").race!.sittingOut).toBe(false);
    expect(sim.act({ type: "race", playerId: "p4", index: 0, skip: true }).error).toBeDefined();
  });

  it("host pause shifts the clock", () => {
    const sim = racing();
    const endsAt = sim.s.race!.endsAt;
    sim.act({ type: "pause", playerId: "p1" });
    expect(sim.act({ type: "race", playerId: "p2", index: 0, skip: true }).error?.code).toBe("BAD_PHASE");
    sim.wait(5_000);
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s.race!.endsAt).toBe(endsAt + 5_000);
    sim.next();
    expect(sim.s.phase).toBe("final");
  });

  it("next/skip/settings are refused during a race", () => {
    const sim = lobby({ mode: "race", packs: PACKS });
    sim.act({ type: "start", playerId: "p1", items: packItems(PACKS), seed: 42 });
    expect(sim.act({ type: "settings", playerId: "p1", raceMs: 60_000 }).error?.code).toBe("BAD_PHASE");
    sim.next();
    for (const type of ["next", "skip"] as const) expect(sim.act({ type, playerId: "p1" }).error?.code).toBe("BAD_PHASE");
    expect(sim.act({ type: "settings", playerId: "p1", family: true }).error?.code).toBe("BAD_PHASE");
    expect(sim.s.phase).toBe("race");
  });

  it("view never contains another player's board or an unsolved answer", () => {
    const sim = racing();
    sim.act({ type: "race", playerId: "p1", index: 0, skip: true });
    const json = JSON.stringify(view(sim, "p2"));
    expect(json).not.toContain(item(sim, 1).text);
    expect(json).not.toContain(item(sim, 0).text);
    expect(JSON.stringify(view(sim, ""))).not.toContain(item(sim, 1).text);
  });

  it("race state stays small: the server's sample of the packs, kept whole", () => {
    const many: Item[] = Array.from({ length: RACE.POOL_SIZE }, (_, i) => ({
      id: `hindisongs-${i + 1}`,
      pack: "hindisongs",
      text: "A fairly long answer text here, as long as most",
      hint: "A hint of about this length, as most hints are",
      aliases: ["One alias of a similar length here too"],
    }));
    const sim = lobby({ mode: "race", packs: ["hindisongs"] });
    sim.content = new Map(many.map((i) => [i.id, i]));
    sim.act({ type: "start", playerId: "p1", items: many, seed: 42 });
    sim.next();
    expect(JSON.stringify(sim.s).length).toBeLessThan(40_000);
  });

  it("without a lookup, a race plays the puzzles it was started with (the Room never reads the catalogue)", () => {
    const sim = lobby({ mode: "race", packs: PACKS });
    const items = packItems(PACKS).slice(0, 5);
    const s0 = reduce(sim.s, { type: "start", playerId: "p1", items, seed: 7 }, sim.t).state;
    expect(s0.race!.items!.map((i) => i.id).sort()).toEqual(s0.race!.pool);
    const s1 = reduce(s0, { type: "tick" }, s0.deadline!).state;
    expect(s1.phase).toBe("race");
    const first = s1.race!.runs.p1!;
    expect(first.item.text).toBe(items.find((i) => i.id === raceItem(s1.race!.pool, 7, 0))!.text);
    const s2 = reduce(s1, { type: "race", playerId: "p1", index: 0, skip: true }, s1.deadline! - 1000).state;
    expect(s2.race!.runs.p1!.item.text).toBe(items.find((i) => i.id === raceItem(s1.race!.pool, 7, 1))!.text);
  });

  it("the pool is frozen at the start: puzzles added or edited mid-race don't change it", () => {
    const sim = racing();
    const pool = [...sim.s.race!.pool];
    expect(pool).toEqual(packItems(PACKS).map((i) => i.id).sort());
    const first = item(sim, 0);
    const second = raceItem(pool, 42, 1);
    // An answer edited mid-puzzle: the player keeps playing (and is checked against) what they were shown.
    sim.content.set(first.id, { ...first, text: "Edited answer now" });
    sim.content.set("idioms-99", { id: "idioms-99", pack: "idioms", text: "Brand new puzzle", hint: "New", aliases: [] });
    sim.act({ type: "race", playerId: "p1", index: 0, guess: first.text });
    expect(run(sim, "p1")).toMatchObject({ idx: 1, solved: 1 });
    expect(sim.s.race!.pool).toEqual(pool);
    expect(run(sim, "p1").item.text).toBe(sim.content.get(second)!.text);
  });

  it("a puzzle deleted mid-race is skipped", () => {
    const sim = racing();
    sim.content.delete(raceItem(sim.s.race!.pool, 42, 1));
    sim.act({ type: "race", playerId: "p1", index: 0, skip: true });
    expect(run(sim, "p1").idx).toBe(2);
    expect(run(sim, "p1").item.text).toBe(item(sim, 2).text);
  });

  it("family mode leaves blocked puzzles out of the pool", () => {
    const sim = racing({ family: true });
    expect(sim.s.race!.pool).not.toContain("movies-7");
    expect(sim.s.race!.pool.length).toBe(packItems(PACKS).length - 1);
    expect(PUZZLES.find((i) => i.id === "movies-7")).toBeDefined();
  });

  it("raceMs outside the list is ignored", () => {
    const sim = lobby({ mode: "race" });
    expect(sim.s.settings.raceMs).toBe(RACE.DEFAULT_MS);
    sim.act({ type: "settings", playerId: "p1", raceMs: 180_000 });
    expect(sim.s.settings.raceMs).toBe(180_000);
    sim.act({ type: "settings", playerId: "p1", raceMs: 5_000 });
    expect(sim.s.settings.raceMs).toBe(180_000);
  });

  it("a test time scale shortens the race clock, not the setting", () => {
    const sim = lobby({ mode: "race", raceMs: 60_000 });
    sim.timeScale = 10;
    sim.act({ type: "start", playerId: "p1", items: packItems(sim.s.settings.packs), seed: 42 });
    expect(sim.s.deadline).toBe(CONFIG.INTRO_MS / 10);
    sim.next();
    expect(sim.s.race!.endsAt).toBe(CONFIG.INTRO_MS / 10 + 6_000);
    expect(sim.s.deadline).toBe(sim.s.race!.endsAt + RACE.GRACE_MS / 10);
    expect(sim.s.settings.raceMs).toBe(60_000);
  });

  it("race start needs two connected players", () => {
    const sim = lobby({ mode: "race" });
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "leave", playerId: "p3" });
    expect(sim.act({ type: "start", playerId: "p1", items: [], seed: 1 }).error?.code).toBe("NOT_ENOUGH_PLAYERS");
  });
});
