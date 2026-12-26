// Behaviour pinned before the reducer was split into one handler per action: each case below was untested.
import { describe, expect, it } from "vitest";
import { CONFIG, sha256Hex, toView, type Action } from "../src";
import { items, lobby, packItems, PUZZLES, Sim } from "./harness";

const initialsOf = (text: string) => text.split(" ").map((w) => w[0]!.toLowerCase());

function toWrite() {
  const sim = lobby({ fake: true, crack: false, rounds: 3 });
  sim.act({ type: "start", playerId: "p1", items, seed: 42 });
  sim.next();
  expect(sim.s.phase).toBe("write");
  return sim;
}

function toVote() {
  const sim = toWrite();
  const [a, b, c] = initialsOf(sim.s.round!.item.text);
  for (const id of ["p1", "p2", "p3"]) sim.act({ type: "fake", playerId: id, text: `${a}x${id} ${b}y ${c}z` });
  expect(sim.s.phase).toBe("vote");
  return sim;
}

describe("rate limits", () => {
  it("guesses: 3 per 5 seconds, then a message naming the limit", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    for (let i = 0; i < CONFIG.GUESS_LIMIT; i++) sim.act({ type: "guess", playerId: "p2", text: "nope" });
    expect(sim.act({ type: "guess", playerId: "p2", text: "nope" }).error).toEqual({ to: "p2", code: "RATE_LIMITED", message: "Slow down: 3 guesses per 5 seconds." });
    sim.wait(CONFIG.GUESS_WINDOW_MS);
    expect(sim.act({ type: "guess", playerId: "p2", text: "nope" }).error).toBeUndefined();
  });

  it("fakes: 3 tries per 5 seconds, refused tries included", () => {
    const sim = toWrite();
    const [a, b, c] = initialsOf(sim.s.round!.item.text);
    for (let i = 0; i < CONFIG.GUESS_LIMIT; i++) expect(sim.act({ type: "fake", playerId: "p2", text: "wrong length" }).error?.code).toBe("BAD_TEXT");
    expect(sim.act({ type: "fake", playerId: "p2", text: `${a}q ${b}y ${c}z` }).error).toEqual({ to: "p2", code: "RATE_LIMITED", message: "Slow down: 3 tries per 5 seconds." });
    expect(sim.s.round!.fakes.p2).toBeUndefined();
    sim.wait(CONFIG.GUESS_WINDOW_MS);
    expect(sim.act({ type: "fake", playerId: "p2", text: `${a}q ${b}y ${c}z` }).error).toBeUndefined();
    expect(sim.s.round!.fakes.p2).toBe(`${a}q ${b}y ${c}z`);
  });

  it("race guesses: 3 per 5 seconds; reveals and skips aren't limited", () => {
    const sim = lobby({ mode: "race", packs: ["idioms"] });
    sim.act({ type: "start", playerId: "p1", items: packItems(["idioms"]), seed: 42 });
    sim.next();
    for (let i = 0; i < CONFIG.GUESS_LIMIT; i++) sim.act({ type: "race", playerId: "p1", index: 0, guess: "zzqx" });
    expect(sim.act({ type: "race", playerId: "p1", index: 0, guess: "zzqx" }).error?.message).toBe("Slow down: 3 guesses per 5 seconds.");
    expect(sim.act({ type: "race", playerId: "p1", index: 0, reveal: true }).error).toBeUndefined();
    expect(sim.act({ type: "race", playerId: "p1", index: 0, skip: true }).error).toBeUndefined();
    expect(sim.s.race!.runs.p1!.idx).toBe(1);
    expect(sim.act({ type: "race", playerId: "p1", index: 1, guess: "   " }).error?.message).toBe("Type a guess.");
  });
});

describe("host-only actions", () => {
  it("each refuses a guest with its own message", () => {
    const sim = lobby();
    const cases: [Action, string][] = [
      [{ type: "settings", playerId: "p2" }, "Only the host can change settings."],
      [{ type: "pause", playerId: "p2" }, "Only the host can pause."],
      [{ type: "resume", playerId: "p2" }, "Only the host can resume."],
      [{ type: "next", playerId: "p2" }, "Only the host can skip ahead."],
      [{ type: "end", playerId: "p2" }, "Only the host can end the game."],
      [{ type: "host", playerId: "p2", target: "p3" }, "Only the host can hand over hosting."],
      [{ type: "start", playerId: "p2", items, seed: 1 }, "Only the host can start."],
      [{ type: "hide", playerId: "p2", target: "o0" }, "Only the host can hide answers."],
      [{ type: "skip", playerId: "p2" }, "Only the host can skip."],
      [{ type: "kick", playerId: "p2", target: "p3" }, "Only the host can remove players."],
      [{ type: "again", playerId: "p2" }, "Only the host can restart."],
    ];
    for (const [action, message] of cases) {
      const before = sim.s;
      expect(sim.act(action).error).toEqual({ to: "p2", code: "NOT_HOST", message });
      expect(sim.s).toBe(before);
    }
  });
});

describe("no-op actions keep the same state object", () => {
  it("pause twice, resume unpaused, next while paused, unknown invite, kicking yourself, a second create", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    const same = (action: Action) => {
      const before = sim.s;
      const r = sim.act(action);
      expect(r.state).toBe(before);
      expect(r.events).toEqual([]);
      expect(r.error).toBeUndefined();
    };
    same({ type: "resume", playerId: "p1" });
    sim.act({ type: "pause", playerId: "p1" });
    same({ type: "pause", playerId: "p1" });
    same({ type: "next", playerId: "p1" });
    same({ type: "invite-status", inviteId: "nope", status: "accepted" });
    same({ type: "kick", playerId: "p1", target: "p1" });
    same({ type: "create", code: "ZZZZ" });
    same({ type: "leave", playerId: "nobody" });
    same({ type: "host", playerId: "p1", target: "nobody" });
  });
});

describe("voting", () => {
  it("kicking a voter removes their fake's vote and their own vote, then ends voting once the rest voted", () => {
    const sim = toVote();
    const options = sim.s.round!.options!;
    const real = options.find((o) => o.real)!;
    sim.act({ type: "vote", playerId: "p3", option: real.id });
    sim.act({ type: "vote", playerId: "p2", option: real.id });
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    expect(sim.s.round!.votes.p3).toBeUndefined();
    expect(sim.s.round!.fakes.p3).toBeUndefined();
    expect(sim.last.events).toEqual([{ type: "kicked", playerId: "p3" }]);
    expect(sim.s.phase).toBe("vote");
    sim.act({ type: "vote", playerId: "p1", option: real.id });
    expect(sim.s.phase).toBe("reveal");
    expect(sim.s.round!.awarded).toEqual({ p1: 300, p2: 300 });
  });

  it("hiding every option reveals at once; hiding a voted option drops its votes", () => {
    const sim = toVote();
    const options = sim.s.round!.options!;
    const target = options.find((o) => o.authors.includes("p2"))!;
    sim.act({ type: "vote", playerId: "p1", option: target.id });
    sim.act({ type: "hide", playerId: "p1", target: target.id });
    expect(sim.s.round!.votes.p1).toBeUndefined();
    expect(sim.act({ type: "vote", playerId: "p3", option: target.id }).error?.message).toBe("That answer was hidden by the host.");
    for (const o of options) sim.act({ type: "hide", playerId: "p1", target: o.id });
    expect(sim.s.phase).toBe("reveal");
  });

  it("refuses votes outside voting, unknown options and your own fake", () => {
    const sim = toWrite();
    expect(sim.act({ type: "vote", playerId: "p1", option: "o0" }).error?.message).toBe("Voting is over.");
    const voting = toVote();
    expect(voting.act({ type: "vote", playerId: "p1", option: "o9" }).error?.message).toBe("Unknown answer.");
    const mine = voting.s.round!.options!.find((o) => o.authors.includes("p1"))!;
    expect(voting.act({ type: "vote", playerId: "p1", option: mine.id }).error?.message).toBe("You can't vote for your own fake.");
    expect(voting.act({ type: "vote", playerId: "zz", option: mine.id }).error).toEqual({ to: "zz", code: "UNKNOWN_PLAYER", message: "Join the room first." });
  });
});

describe("settings mid-game", () => {
  function playing() {
    const sim = lobby({ fake: false, rounds: 5 });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    return sim;
  }

  it("new packs need the server's pool, which replaces the remaining puzzles and re-plans", () => {
    const sim = playing();
    expect(sim.act({ type: "settings", playerId: "p1", packs: ["movies"] }).error).toEqual({ to: "p1", code: "BAD_MESSAGE", message: "Packs couldn't be loaded." });
    const pool = PUZZLES.filter((i) => i.pack === "movies").slice(0, 2);
    sim.act({ type: "settings", playerId: "p1", packs: ["movies", "movies"], packNames: { movies: "Movies" }, pool });
    expect(sim.s.settings.packs).toEqual(["movies"]);
    expect(sim.s.pool.map((i) => i.id)).toEqual(pool.map((i) => i.id));
    expect(sim.s.packNames.movies).toBe("Movies");
    expect(sim.s.plan).toEqual(["crack", "crack", "crack"]);
  });

  it("family mode drops blocked puzzles from the rest of the game", () => {
    const sim = playing();
    const pool = PUZZLES.filter((i) => i.pack === "movies").slice(5, 8);
    sim.act({ type: "settings", playerId: "p1", packs: ["movies"], pool });
    sim.act({ type: "settings", playerId: "p1", family: true });
    expect(sim.s.pool.map((i) => i.id)).toEqual(["movies-6", "movies-8"]);
  });

  it("switching timers off and on in play applies to the current stage", () => {
    const sim = playing();
    sim.act({ type: "settings", playerId: "p1", speed: "untimed" });
    expect(sim.s.deadline).toBeNull();
    sim.act({ type: "settings", playerId: "p1", speed: "fast" });
    expect(sim.s.deadline! - sim.t).toBe(7_000);
  });

  it("refuses settings after the game and keeps mode in the lobby only", () => {
    const sim = playing();
    sim.act({ type: "settings", playerId: "p1", mode: "race" });
    expect(sim.s.settings.mode).toBe("classic");
    sim.act({ type: "end", playerId: "p1" });
    expect(sim.act({ type: "settings", playerId: "p1", rounds: 3 }).error?.message).toBe("The game is over. Play again to change settings.");
  });
});

describe("pause", () => {
  it("resuming with under a second left gives a second", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    sim.t = sim.s.deadline! - 200;
    sim.act({ type: "pause", playerId: "p1" });
    sim.t += 50_000;
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s.deadline! - sim.t).toBe(1_000);
  });

  it("resuming a timer that had already run out when it was paused ends the phase at once", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    sim.t = sim.s.deadline! + 200;
    sim.act({ type: "pause", playerId: "p1" });
    sim.t += 50_000;
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s.deadline).toBe(sim.t);
  });

  it("in an untimed game, pause has nothing to freeze", () => {
    const sim = lobby({ fake: false, speed: "untimed" });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    const before = sim.s;
    expect(sim.act({ type: "pause", playerId: "p1" }).state).toBe(before);
  });
});

describe("play again", () => {
  it("only after the game; back to the lobby with scores reset and away players dropped", () => {
    const sim = lobby({ fake: false, rounds: 3 });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    expect(sim.act({ type: "again", playerId: "p1" }).error?.message).toBe("The game isn't over yet.");
    sim.next();
    sim.act({ type: "guess", playerId: "p2", text: sim.s.round!.item.text });
    sim.act({ type: "leave", playerId: "p3" });
    sim.act({ type: "end", playerId: "p1" });
    expect(sim.s.gamesPlayed).toBe(1);
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "lobby", round: null, plan: [], pool: [], deadline: null, paused: null, race: null, prevScores: {}, order: ["p1", "p2"] });
    expect(sim.s.players.p2!.score).toBe(0);
    expect(sim.s.players.p2!.stats).toEqual({ solves: 0, firstSolves: 0, fooled: 0, foundReal: 0, fastest: null });
  });
});

describe("a whole evening, replayed", () => {
  it("produces exactly the same rooms and views", async () => {
    const sim = lobby({ rounds: 4 });
    const frames: unknown[] = [];
    const record = () => frames.push({ t: sim.t, room: sim.s, events: sim.last.events, error: sim.last.error, views: ["p1", "p2", "p3", ""].map((me) => toView(sim.s, me, sim.t)) });
    const step = (action: Action) => {
      sim.act(action);
      record();
    };
    const tick = () => {
      sim.next();
      record();
    };
    step({ type: "react", playerId: "p2", emoji: "🔥" });
    step({ type: "start", playerId: "p1", items, seed: 9 });
    tick();
    step({ type: "guess", playerId: "p2", text: "piece" });
    tick();
    step({ type: "guess", playerId: "p3", text: sim.s.round!.item.text });
    step({ type: "pause", playerId: "p1" });
    sim.t += 30_000;
    step({ type: "resume", playerId: "p1" });
    while (sim.s.phase !== "write") tick();
    const [a, b, c] = initialsOf(sim.s.round!.item.text);
    step({ type: "fake", playerId: "p1", text: `${a}aa ${b}bb ${c}cc` });
    step({ type: "fake", playerId: "p2", text: `${a}AA ${b}BB ${c}CC` });
    step({ type: "fake", playerId: "p3", text: `${a}dd ${b}ee ${c}ff` });
    const options = sim.s.round!.options!;
    step({ type: "vote", playerId: "p1", option: options.find((o) => o.authors.includes("p3"))!.id });
    step({ type: "vote", playerId: "p2", option: options.find((o) => o.real)!.id });
    step({ type: "vote", playerId: "p3", option: options.find((o) => o.authors.includes("p1"))!.id });
    tick();
    step({ type: "host", playerId: "p1", target: "p2" });
    step({ type: "settings", playerId: "p2", rounds: 3, speed: "relaxed" });
    tick();
    tick();
    step({ type: "skip", playerId: "p2" });
    step({ type: "next", playerId: "p2" });
    step({ type: "kick", playerId: "p2", target: "p3" });
    step({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", avatar: "🐸" });
    while ((sim.s.phase as string) !== "final") tick();
    step({ type: "again", playerId: "p2" });
    step({ type: "settings", playerId: "p2", mode: "race", packs: ["idioms", "tv"], raceMs: 60_000, family: true });
    step({ type: "start", playerId: "p2", items: packItems(["idioms", "tv"]), seed: 5 });
    tick();
    const run = (id: string) => sim.s.race!.runs[id]!;
    step({ type: "race", playerId: "p2", index: 0, guess: run("p2").item.text });
    step({ type: "race", playerId: "p4", index: 0, guess: "nope nope" });
    step({ type: "race", playerId: "p4", index: 0, reveal: true });
    step({ type: "race", playerId: "p1", index: 0, skip: true });
    step({ type: "pause", playerId: "p2" });
    sim.t += 4_000;
    step({ type: "resume", playerId: "p2" });
    step({ type: "race", playerId: "p1", index: 1, guess: run("p1").item.text.split(" ")[0]! });
    tick();
    // One hash per step keeps the snapshot small; the last step is kept whole so a failure shows what moved.
    const hashes = await Promise.all(frames.map(async (f, step) => `${step} ${(await sha256Hex(JSON.stringify(f))).slice(0, 16)}`));
    expect(hashes).toMatchSnapshot();
    expect(frames.at(-1)).toMatchSnapshot();
  });
});

describe("invites", () => {
  it("answering an invite records the status", () => {
    const sim = new Sim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [{ id: "i1", accountId: "acct-1", friendId: "F1", name: "One", avatar: "🐼" }] });
    sim.act({ type: "invite-status", inviteId: "i1", status: "declined" });
    expect(sim.s.invites[0]!.status).toBe("declined");
  });
});

describe("reactions", () => {
  it("a new seat has never reacted; a reaction at time 0 is kept as 0 and still limits the next", () => {
    const sim = lobby();
    expect(sim.s.players.p2!.lastReact).toBeNull();
    sim.act({ type: "react", playerId: "p2", emoji: "🔥" });
    expect(sim.s.players.p2!.lastReact).toBe(0);
    sim.t = CONFIG.REACT_MIN_MS - 1;
    expect(sim.act({ type: "react", playerId: "p2", emoji: "🔥" }).events).toEqual([]);
    sim.t = CONFIG.REACT_MIN_MS;
    expect(sim.act({ type: "react", playerId: "p2", emoji: "🔥" }).events).toHaveLength(1);
  });
});

describe("start with no playable puzzles", () => {
  it("a family game whose puzzles are all blocked is refused, like a race, and nothing changes", () => {
    const blocked = PUZZLES.filter((i) => i.id === "movies-7");
    for (const mode of ["classic", "race"] as const) {
      const sim = lobby({ mode, family: true });
      const before = sim.s;
      expect(sim.act({ type: "start", playerId: "p1", items: blocked, seed: 1 }).error).toEqual({ to: "p1", code: "NO_ITEMS", message: "No puzzles in the selected packs." });
      expect(sim.s).toBe(before);
    }
  });
});
