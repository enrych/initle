import { describe, expect, it } from "vitest";
import { CONFIG, INVITE_TTL_MS, ROUND_REVEAL_MS, initialRoundsRoom, reduceRounds, type RoundsAction } from "../../src";
import { INITIALS, NAMES, RoundsSim, lobby, playing, told } from "./harness";

describe("a new room", () => {
  it("waits in the lobby with the default game: 5 rounds of 90 seconds, on initials of 1 to 3 letters", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF" });
    expect(sim.s).toEqual({
      code: "BCDF",
      created: true,
      hostId: null,
      settings: { roundCount: 5, roundMs: 90_000, letters: { min: 1, max: 3 } },
      players: {},
      order: [],
      phase: "lobby",
      deadline: null,
      banned: [],
      bannedAccounts: [],
      ownerId: null,
      ownerAccountId: null,
      invites: [],
      paused: null,
    });
    const created = sim.s;
    expect(sim.act({ type: "create", code: "ZZZZ" }).state).toBe(created);
  });

  it("can't be joined before it is created", () => {
    const join: RoundsAction = { type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", photoUrl: null };
    expect(reduceRounds(initialRoundsRoom("BCDF"), join, 0).error).toEqual({ to: "p1", code: "ROOM_NOT_FOUND", message: "That room doesn't exist." });
  });

  it("seats players in join order; the first one hosts", () => {
    const sim = lobby();
    expect(sim.s).toMatchObject({ order: ["p1", "p2", "p3"], hostId: "p1", ownerId: "p1" });
    expect(sim.s.players.p2).toEqual({ id: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null, accountId: null, friendId: null, score: 0, connected: true, joinedAt: 0 });
  });

  it("keeps invites working: friends invited with the room, more by a seated player, shown in the lobby", () => {
    const friend = (n: number) => ({ id: `inv${n}`, accountId: `acct-${n}`, friendId: `F${n}`, name: `Friend ${n}` });
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A", invites: [friend(1)] });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", photoUrl: null, account: { accountId: "acct-A", friendId: "FA" } });
    sim.act({ type: "invite", inviterToken: "tok-ada-xxxx", list: [friend(2)] });
    sim.act({ type: "invite-status", inviteId: "inv2", status: "declined" });
    expect(sim.view("p1").invites).toEqual([
      { id: "inv1", friendId: "F1", name: "Friend 1", status: "open", expiresAt: INVITE_TTL_MS, notified: false },
      { id: "inv2", friendId: "F2", name: "Friend 2", status: "declined", expiresAt: INVITE_TTL_MS, notified: false },
    ]);
    sim.act({ type: "join", playerId: "p2", token: "tok-f1-xxxx", name: "Friend 1", photoUrl: null, account: { accountId: "acct-1", friendId: "F1" } });
    expect(sim.view("p1").invites.map((invite) => invite.id)).toEqual(["inv2"]);
    expect(sim.s.hostId).toBe("p1");
  });

  it("throws on an action it doesn't know", () => {
    expect(() => reduceRounds(initialRoundsRoom("BCDF"), { type: "guess" } as unknown as RoundsAction, 0)).toThrow("reduce: unknown action guess");
  });
});

describe("settings", () => {
  it("the host sets the rounds, the round length and the letters, together or one at a time", () => {
    const sim = lobby();
    sim.act({ type: "settings", playerId: "p1", roundCount: 10, roundMs: 120_000 });
    expect(sim.s.settings).toEqual({ roundCount: 10, roundMs: 120_000, letters: { min: 1, max: 3 } });
    sim.act({ type: "settings", playerId: "p1", roundCount: 3 });
    expect(sim.s.settings).toEqual({ roundCount: 3, roundMs: 120_000, letters: { min: 1, max: 3 } });
    sim.act({ type: "settings", playerId: "p1", roundMs: 60_000 });
    expect(sim.s.settings).toEqual({ roundCount: 3, roundMs: 60_000, letters: { min: 1, max: 3 } });
    sim.act({ type: "settings", playerId: "p1", letters: { min: 1, max: 1 } });
    expect(sim.s.settings).toEqual({ roundCount: 3, roundMs: 60_000, letters: { min: 1, max: 1 } });
  });

  it("a message that changes nothing returns the very room it was given", () => {
    const sim = lobby({ roundCount: 4 });
    const before = sim.s;
    expect(sim.act({ type: "settings", playerId: "p1" })).toEqual({ state: before, events: [] });
    expect(sim.act({ type: "settings", playerId: "p1", roundCount: 4 }).state).toBe(before);
    expect(sim.act({ type: "settings", playerId: "p1", roundCount: 4, roundMs: 90_000 }).state).toBe(before);
    expect(sim.act({ type: "settings", playerId: "p1", letters: { min: 1, max: 3 } }).state).toBe(before);
  });

  it("only the host, and only in the lobby", () => {
    const sim = lobby();
    expect(sim.act({ type: "settings", playerId: "p2", roundCount: 3 }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can change settings." });
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    const started = sim.s;
    expect(sim.act({ type: "settings", playerId: "p1", roundCount: 3 }).error).toEqual({ to: "p1", code: "BAD_PHASE", message: "Settings can only change in the lobby." });
    expect(sim.s).toBe(started);
  });
});

describe("starting a game", () => {
  it("the round runs for the length the host picked", () => {
    for (const roundMs of [60_000, 90_000, 120_000] as const) {
      const sim = lobby({ roundMs });
      sim.t = 1_000;
      sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
      expect(sim.s).toMatchObject({ phase: "round", deadline: 1_000 + roundMs, initials: INITIALS.slice(0, 5) });
    }
  });

  it("each refusal has its own code and message, and changes nothing", () => {
    const sim = lobby({ roundCount: 4 });
    const lobbyRoom = sim.s;
    const initials = INITIALS.slice(0, 4);
    expect(sim.act({ type: "start", playerId: "p2", initials }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can start." });
    expect(sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 3) }).error).toEqual({ to: "p1", code: "TRY_AGAIN", message: "The rounds couldn't be set up, try again." });
    expect(sim.s).toBe(lobbyRoom);
    sim.act({ type: "start", playerId: "p1", initials });
    expect(sim.act({ type: "start", playerId: "p1", initials }).error).toEqual({ to: "p1", code: "BAD_PHASE", message: "Game already started." });

    const alone = new RoundsSim();
    alone.act({ type: "create", code: "BCDF" });
    alone.act({ type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", photoUrl: null });
    expect(alone.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) }).error).toEqual({ to: "p1", code: "NOT_ENOUGH_PLAYERS", message: "Need at least 2 players." });
  });

  it("drops the seats of players who are away, and starts everyone at zero", () => {
    const sim = lobby();
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    expect(sim.s.order).toEqual(["p1", "p3"]);
    expect(sim.round.playerIds).toEqual(["p1", "p3"]);
  });
});

describe("a round's clock", () => {
  it("only the server's round end closes a round, and only once its clock has run out", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 59_999;
    const open = sim.s;
    expect(sim.act({ type: "round-end", misses: [] }).state).toBe(open);
    expect(sim.act({ type: "next", playerId: "p1" }).state).toBe(open);
    sim.find("p1", NAMES.breakingBad);
    expect(sim.round.finds.p1).toEqual([NAMES.breakingBad]);
    sim.t = 60_000;
    const due = sim.s;
    expect(sim.act({ type: "tick" }).state).toBe(due);
    expect(sim.find("p1", NAMES.bigBang).state).toBe(due);
    sim.act({ type: "round-end", misses: [] });
    expect(sim.s.phase).toBe("reveal");
    const revealed = sim.s;
    expect(sim.act({ type: "round-end", misses: [NAMES.bugsBunny] }).state).toBe(revealed);
  });

  it("a find counts by when the server received it, not when its lookup came back", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 60_300;
    sim.find("p1", NAMES.breakingBad, 59_999);
    const before = sim.s;
    expect(sim.find("p2", NAMES.bigBang, 60_000).state).toBe(before);
    expect(sim.round.finds).toEqual({ p1: [NAMES.breakingBad] });
    sim.act({ type: "round-end", misses: [] });
    const revealing = sim.s;
    expect(sim.find("p3", NAMES.badBoys, 59_000).state).toBe(revealing);
  });

  it("a find received before a pause counts while paused; one received during the pause doesn't", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 20_000;
    sim.act({ type: "pause", playerId: "p1" });
    sim.t = 20_400;
    sim.find("p1", NAMES.breakingBad, 19_999);
    const before = sim.s;
    expect(sim.find("p2", NAMES.bigBang, 20_000).state).toBe(before);
    expect(sim.find("p2", NAMES.bigBang, 20_400).state).toBe(before);
    expect(sim.round.finds).toEqual({ p1: [NAMES.breakingBad] });
  });

  it("a round end that comes late still gives the reveal its full time, and a late alarm the next round", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 60_000 + 45_000;
    sim.act({ type: "round-end", misses: [] });
    expect(sim.s).toMatchObject({ phase: "reveal", deadline: sim.t + ROUND_REVEAL_MS });
    sim.t += ROUND_REVEAL_MS + 75_000;
    sim.act({ type: "tick" });
    expect(sim.s).toMatchObject({ phase: "round", deadline: sim.t + 60_000, round: { index: 1 } });
  });

  it("a find is too late in the lobby, in a reveal and after the game", () => {
    const sim = lobby({ roundCount: 3 });
    const tooLate = () => {
      const before = sim.s;
      expect(sim.find("p1", NAMES.breakingBad)).toEqual({ state: before, events: told("p1", "too-late") });
    };
    tooLate();
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 3) });
    for (let round = 0; round < 3; round++) {
      sim.endRound();
      tooLate();
      sim.endReveal();
    }
    expect(sim.s.phase).toBe("final");
    tooLate();
  });

  it("the typist, and nobody else, is told what became of each find", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.act({ type: "leave", playerId: "p3" });
    sim.endRound();
    sim.endReveal();
    expect(sim.find("p1", NAMES.spiderMan).events).toEqual(told("p1", "counted"));
    expect(sim.find("p2", NAMES.spiderMan).events).toEqual(told("p2", "counted"));
    const before = sim.s;
    expect(sim.find("p1", NAMES.spiderMan)).toEqual({ state: before, events: told("p1", "already-found") });
    expect(sim.find("stranger", NAMES.spiderMan)).toEqual({ state: before, events: told("stranger", "not-in-round") });
    sim.toDeadline();
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", photoUrl: null });
    const due = sim.s;
    expect(sim.find("p3", NAMES.steveMartin, sim.t - 1)).toEqual({ state: due, events: told("p3", "not-in-round") });
    expect(sim.find("p1", NAMES.steveMartin)).toEqual({ state: due, events: told("p1", "too-late") });
  });

  it("a find received while the game is paused is answered as paused", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 20_000;
    sim.act({ type: "pause", playerId: "p1" });
    const paused = sim.s;
    expect(sim.find("p2", NAMES.bigBang, 20_500)).toEqual({ state: paused, events: told("p2", "paused") });
  });

  it("the reveal moves on by itself after a fixed time, or at once when the host says next", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.endRound();
    sim.t = 60_000 + ROUND_REVEAL_MS - 1;
    const revealing = sim.s;
    expect(sim.act({ type: "tick" }).state).toBe(revealing);
    expect(sim.act({ type: "next", playerId: "p2" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can skip ahead." });
    sim.t += 1;
    sim.act({ type: "tick" });
    expect(sim.s).toMatchObject({ phase: "round", deadline: 60_000 + ROUND_REVEAL_MS + 60_000, round: { index: 1 } });

    sim.endRound();
    sim.t += 2_000;
    sim.act({ type: "next", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "round", deadline: sim.t + 60_000, round: { index: 2 } });
  });

  it("a test time scale divides the round and the reveal; the setting keeps its real length", () => {
    const sim = lobby({ roundMs: 60_000 });
    sim.timeScale = 20;
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    expect(sim.s).toMatchObject({ deadline: 3_000, settings: { roundMs: 60_000 } });
    sim.endRound();
    expect(sim.s.deadline).toBe(3_000 + ROUND_REVEAL_MS / 20);
  });
});

describe("joining", () => {
  const deeJoins: RoundsAction = { type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", photoUrl: null };
  const turnedAway = { to: "p4", code: "GAME_IN_PROGRESS", message: "Game in progress. You'll be in the next one." };

  it("a game is played by the seats it started with: a newcomer is turned away until the room is back in the lobby", () => {
    const sim = playing({ roundCount: 3 });
    for (let round = 0; round < 3; round++) {
      const playingRound = sim.s;
      expect(sim.act(deeJoins)).toEqual({ state: playingRound, events: [], error: turnedAway });
      sim.endRound();
      const revealing = sim.s;
      expect(sim.act(deeJoins)).toEqual({ state: revealing, events: [], error: turnedAway });
      sim.endReveal();
    }
    const over = sim.s;
    expect(sim.act(deeJoins)).toEqual({ state: over, events: [], error: turnedAway });
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.act(deeJoins).error).toBeUndefined();
    expect(sim.s.order).toEqual(["p1", "p2", "p3", "p4"]);
  });

  it("a player of the game always gets their own seat back, also from another device of their account", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF" });
    sim.act({ type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", photoUrl: null });
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", photoUrl: null, account: { accountId: "acct-B", friendId: "FB" } });
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    sim.find("p2", NAMES.breakingBad);
    sim.act({ type: "leave", playerId: "p2" });
    expect(sim.act({ type: "join", playerId: "p9", token: "tok-bo-phone", name: "Bo", photoUrl: null, account: { accountId: "acct-B", friendId: "FB" } }).error).toBeUndefined();
    expect(sim.s.order).toEqual(["p1", "p2"]);
    expect(sim.s.players.p2).toMatchObject({ connected: true, token: "tok-bo-phone" });
    expect(sim.round.finds.p2).toEqual([NAMES.breakingBad]);
  });
});

describe("a round's players", () => {
  it("are the players here when it begins: a seat that left stops counting as a miss from the next round", () => {
    const sim = playing();
    sim.act({ type: "leave", playerId: "p3" });
    expect(sim.round.playerIds).toEqual(["p1", "p2", "p3"]);
    sim.find("p1", NAMES.breakingBad);
    sim.endRound();
    expect(sim.revealed.names[0]!.points).toBe(3);
    sim.endReveal();
    expect(sim.round.playerIds).toEqual(["p1", "p2"]);
    sim.find("p1", NAMES.spiderMan);
    sim.endRound();
    expect(sim.revealed.names[0]!.points).toBe(2);
    expect(sim.view("p1").reveal!.pointsByPlayer).toEqual({ p1: 2, p2: 0 });
  });

  it("and the players who come back while it runs, paused or not", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "leave", playerId: "p3" });
    sim.endRound();
    sim.endReveal();
    expect(sim.round.playerIds).toEqual(["p1"]);
    sim.t += 59_999;
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", photoUrl: null });
    expect(sim.round.playerIds).toEqual(["p1", "p3"]);
    sim.act({ type: "pause", playerId: "p1" });
    sim.t += 600_000;
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null });
    expect(sim.round.playerIds).toEqual(["p1", "p3", "p2"]);
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null });
    expect(sim.round.playerIds).toEqual(["p1", "p3", "p2"]);
  });

  it("but not a player who comes back once its clock has run out, or during the reveal", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.act({ type: "leave", playerId: "p3" });
    sim.endRound();
    sim.endReveal();
    sim.toDeadline();
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", photoUrl: null });
    expect(sim.round.playerIds).toEqual(["p1", "p2"]);
    sim.act({ type: "leave", playerId: "p3" });
    sim.act({ type: "round-end", misses: [] });
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", photoUrl: null });
    expect(sim.revealed.playerIds).toEqual(["p1", "p2"]);
    sim.endReveal();
    expect(sim.round.playerIds).toEqual(["p1", "p2", "p3"]);
  });
});

describe("leaving", () => {
  it("keeps the seat and what it found; the player can come back and go on in the same round", () => {
    const sim = playing();
    sim.find("p3", NAMES.breakingBad);
    sim.act({ type: "leave", playerId: "p3" });
    expect(sim.s.players.p3!.connected).toBe(false);
    expect(sim.round.playerIds).toEqual(["p1", "p2", "p3"]);
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", photoUrl: null });
    sim.find("p3", NAMES.bigBang);
    sim.endRound();
    expect(sim.s.players.p3).toMatchObject({ connected: true, score: 6 });
  });

  it("when the host leaves, the next player here hosts; mid-game the host doesn't change back", () => {
    const sim = playing();
    sim.act({ type: "leave", playerId: "p1" });
    expect(sim.s.hostId).toBe("p2");
    sim.act({ type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", photoUrl: null });
    expect(sim.s.hostId).toBe("p2");
  });

  it("everyone leaving freezes the round; the first one back resumes it with the time it had left", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 20_000;
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    expect(sim.s).toMatchObject({ phase: "round", deadline: null, paused: { since: 20_000, remaining: 40_000, auto: true } });
    sim.t = 3_600_000;
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null });
    expect(sim.s).toMatchObject({ paused: null, deadline: 3_600_000 + 40_000, hostId: "p2" });
    sim.find("p2", NAMES.breakingBad);
    expect(sim.round.finds.p2).toEqual([NAMES.breakingBad]);
  });

  it("a rejoin with another token is turned away", () => {
    const sim = playing();
    expect(sim.act({ type: "join", playerId: "p2", token: "tok-wrong-xx", name: "Ben", photoUrl: null }).error).toEqual({ to: "p2", code: "UNKNOWN_PLAYER", message: "Session mismatch. Reload to rejoin." });
  });
});

describe("kicking", () => {
  it("only the host; the kicked player can't come back, and everyone is told who went", () => {
    const sim = playing();
    expect(sim.act({ type: "kick", playerId: "p2", target: "p3" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can remove players." });
    const before = sim.s;
    expect(sim.act({ type: "kick", playerId: "p1", target: "p1" }).state).toBe(before);
    expect(sim.act({ type: "kick", playerId: "p1", target: "nobody" }).state).toBe(before);
    expect(sim.act({ type: "kick", playerId: "p1", target: "p3" }).events).toEqual([{ type: "kicked", playerId: "p3" }]);
    expect(sim.s).toMatchObject({ order: ["p1", "p2"], banned: ["tok-p3-xxxx"], hostId: "p1" });
    expect(sim.act({ type: "join", playerId: "p9", token: "tok-p3-xxxx", name: "Cy", photoUrl: null }).error).toEqual({ to: "p9", code: "BANNED", message: "The host removed you from this room." });
  });

  it("mid-round, the kicked player's finds go with them and the round is scored without them", () => {
    const sim = playing();
    sim.find("p3", NAMES.breakingBad);
    sim.find("p2", NAMES.breakingBad);
    sim.find("p3", NAMES.bigBang);
    sim.find("p1", NAMES.badBoys);
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    expect(sim.round.playerIds).toEqual(["p1", "p2"]);
    expect(sim.round.finds).toEqual({ p1: [NAMES.badBoys], p2: [NAMES.breakingBad] });
    sim.endRound();
    expect(sim.revealed.names).toEqual([
      { ...NAMES.badBoys, finderIds: ["p1"], points: 2 },
      { ...NAMES.breakingBad, finderIds: ["p2"], points: 2 },
    ]);
  });

  it("during a reveal, the kicked player leaves it; the points the others scored stand", () => {
    const sim = playing();
    sim.find("p3", NAMES.breakingBad);
    sim.find("p2", NAMES.breakingBad);
    sim.find("p3", NAMES.bigBang);
    sim.endRound();
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    expect(sim.view("p1").reveal).toEqual({ names: [{ ...NAMES.breakingBad, finderIds: ["p2"], points: 2 }], misses: [], pointsByPlayer: { p1: 0, p2: 2 } });
    expect(sim.s.players.p2!.score).toBe(2);
    expect(JSON.stringify(sim.view("p1"))).not.toContain("p3");
  });
});

describe("pausing", () => {
  it("only the host; a pause freezes the clock, a resume gives back what was left", () => {
    const sim = playing({ roundMs: 60_000 });
    expect(sim.act({ type: "pause", playerId: "p2" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can pause." });
    sim.t = 15_000;
    sim.act({ type: "pause", playerId: "p1" });
    const paused = sim.s;
    expect(sim.act({ type: "pause", playerId: "p1" }).state).toBe(paused);
    expect(sim.act({ type: "next", playerId: "p1" }).state).toBe(paused);
    expect(sim.act({ type: "round-end", misses: [] }).state).toBe(paused);
    sim.t = 900_000;
    expect(sim.act({ type: "tick" }).state).toBe(paused);
    expect(sim.act({ type: "resume", playerId: "p2" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can resume." });
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s).toMatchObject({ paused: null, deadline: 900_000 + 45_000 });
    const resumed = sim.s;
    expect(sim.act({ type: "resume", playerId: "p1" }).state).toBe(resumed);
  });

  it("a pause after the round's clock ran out doesn't reopen the round when it is resumed", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 60_200;
    sim.act({ type: "pause", playerId: "p1" });
    expect(sim.s.paused).toMatchObject({ remaining: 0 });
    sim.t = 500_000;
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "round", deadline: 500_000, paused: null });
    const due = sim.s;
    expect(sim.find("p1", NAMES.breakingBad).state).toBe(due);
    sim.act({ type: "round-end", misses: [] });
    expect(sim.s.phase).toBe("reveal");
    expect(sim.revealed.names).toEqual([]);
  });

  it("nor does everyone leaving after the clock ran out, and the first one coming back", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 60_200;
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    expect(sim.s.paused).toMatchObject({ remaining: 0, auto: true });
    sim.t = 500_000;
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null });
    expect(sim.s).toMatchObject({ phase: "round", deadline: 500_000, paused: null });
    const due = sim.s;
    expect(sim.find("p2", NAMES.breakingBad).state).toBe(due);
    sim.act({ type: "round-end", misses: [] });
    expect(sim.s.phase).toBe("reveal");
  });

  it("a resume with under a second left still gives a second", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 59_800;
    sim.act({ type: "pause", playerId: "p1" });
    sim.t = 500_000;
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s.deadline).toBe(501_000);
  });

  it("a reveal can be paused too, and a lobby has nothing to pause", () => {
    const sim = lobby();
    const waiting = sim.s;
    expect(sim.act({ type: "pause", playerId: "p1" }).state).toBe(waiting);
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    sim.endRound();
    sim.t += 10_000;
    sim.act({ type: "pause", playerId: "p1" });
    expect(sim.s.paused).toMatchObject({ remaining: ROUND_REVEAL_MS - 10_000 });
    const paused = sim.s;
    expect(sim.act({ type: "next", playerId: "p1" }).state).toBe(paused);
    sim.t += 60_000;
    sim.act({ type: "resume", playerId: "p1" });
    expect(sim.s.deadline).toBe(sim.t + ROUND_REVEAL_MS - 10_000);
  });

  it("a game the host paused stays paused when everyone leaves and someone returns", () => {
    const sim = playing();
    sim.act({ type: "pause", playerId: "p1" });
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", photoUrl: null });
    expect(sim.s).toMatchObject({ deadline: null, paused: { auto: false } });
  });
});

describe("handing over hosting", () => {
  it("the new host runs the game from then on", () => {
    const sim = playing();
    expect(sim.act({ type: "host", playerId: "p2", target: "p3" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can hand over hosting." });
    sim.act({ type: "host", playerId: "p1", target: "p2" });
    expect(sim.s).toMatchObject({ hostId: "p2", ownerId: "p2" });
    expect(sim.act({ type: "pause", playerId: "p1" }).error?.code).toBe("NOT_HOST");
    expect(sim.act({ type: "pause", playerId: "p2" }).error).toBeUndefined();
  });
});

describe("ending the game early", () => {
  it("only the host; nothing to end in the lobby or once the game is over", () => {
    const sim = lobby({ roundCount: 3 });
    const waiting = sim.s;
    expect(sim.act({ type: "end", playerId: "p1" }).state).toBe(waiting);
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 3) });
    expect(sim.act({ type: "end", playerId: "p2" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can end the game." });
    sim.act({ type: "end", playerId: "p1" });
    const over = sim.s;
    expect(sim.act({ type: "end", playerId: "p1" }).state).toBe(over);
  });

  it("mid-round: straight to the leaderboard with the scores so far; the round being played isn't scored", () => {
    const sim = playing();
    sim.find("p2", NAMES.breakingBad);
    sim.endRound();
    sim.endReveal();
    sim.find("p3", NAMES.spiderMan);
    sim.act({ type: "end", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "final", deadline: null, paused: null });
    expect(sim.s).not.toHaveProperty("round");
    expect(sim.s).not.toHaveProperty("initials");
    expect(sim.view(null)).toMatchObject({ round: null, reveal: null, standings: [{ id: "p2", score: 3, rank: 1 }, { id: "p1", score: 0, rank: 2 }, { id: "p3", score: 0, rank: 2 }] });
  });

  it("from a reveal, and from a paused game, which is no longer paused", () => {
    const revealing = playing();
    revealing.find("p1", NAMES.breakingBad);
    revealing.endRound();
    revealing.act({ type: "end", playerId: "p1" });
    expect(revealing.s).toMatchObject({ phase: "final", deadline: null });
    expect(revealing.s.players.p1!.score).toBe(3);

    const paused = playing();
    paused.act({ type: "pause", playerId: "p1" });
    paused.act({ type: "end", playerId: "p1" });
    expect(paused.s).toMatchObject({ phase: "final", deadline: null, paused: null });
  });

  it("lets a group restart with a latecomer", () => {
    const sim = playing();
    const dee: RoundsAction = { type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", photoUrl: null };
    expect(sim.act(dee).error?.code).toBe("GAME_IN_PROGRESS");
    sim.act({ type: "end", playerId: "p1" });
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.act(dee).error).toBeUndefined();
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 5) });
    expect(sim.round.playerIds).toEqual(["p1", "p2", "p3", "p4"]);
  });
});

describe("a full room", () => {
  it("has ten seats", () => {
    const sim = lobby();
    for (let n = 4; n <= CONFIG.MAX_PLAYERS; n++) sim.act({ type: "join", playerId: `p${n}`, token: `tok-p${n}-xxxx`, name: `Player ${n}`, photoUrl: null });
    expect(sim.act({ type: "join", playerId: "late", token: "tok-late-xxx", name: "Late", photoUrl: null }).error).toEqual({ to: "late", code: "ROOM_FULL", message: "This room is full." });
  });
});
