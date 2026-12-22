// Classic rooms played by bots (plain WebSockets) that know the answers: scoring, standings and awards, then the
// seats: kick, leave, host handover, ending the game and a late joiner, and reactions. The rooms play untimed, so a
// stage moves only when the host taps Next: every solve lands on the stage the test chose.
import { CONFIG, REACTIONS, type View } from "@initle/core";
import { AVATAR, newToken } from "../support/api";
import { answersShowing, KNOWN_PACK } from "../support/catalogue";
import { expect, test } from "../support/fixtures";
import { joinRoom, openRoom, openStage, seatBots, type RoomBot } from "../support/room-bot";

/** The first stage (0-based) that shows word lengths: from there a board tells every known answer apart (at stage 0,
 * two idioms share their initials). */
const LENGTHS_STAGE = 1;
/** Crack rounds only, as few as a game has, and no timers. */
const UNTIMED_CRACK_GAME = { packs: [KNOWN_PACK], rounds: CONFIG.ROUNDS_MIN, crack: true, fake: false, speed: "untimed" } as const;

test("Classic: solving scores the stage's points, the first solver's bonus and the last round's multiplier", async ({ baseURL }) => {
  const [ana, ben, cy] = await seatBots(baseURL!, ["Ana", "Ben", "Cy"]);
  const stage = await openStage(baseURL!, ana.view().code);
  await startGame(ana, [ana, ben, cy]);

  // Round 1: Ben solves first, Cy a stage later; Ana never does.
  await playRound([ana, ben, cy], 0);
  await showStage(ana, LENGTHS_STAGE);
  const answer = await crack(ben);
  await showStage(ana, LENGTHS_STAGE + 1);
  await crack(cy);
  const revealed = await revealAnswer(ana);
  expect(revealed.reveal!.answer).toBe(answer);
  const firstRound = { [ana.view().me]: 0, [ben.view().me]: CONFIG.STAGE_POINTS[LENGTHS_STAGE] + CONFIG.FIRST_BONUS, [cy.view().me]: CONFIG.STAGE_POINTS[LENGTHS_STAGE + 1] };
  expect(pointsById(revealed)).toEqual(firstRound);
  expect(revealed.standings!.map((s) => [s.id, s.rank, s.delta])).toEqual([
    [ben.view().me, 1, firstRound[ben.view().me]],
    [cy.view().me, 2, firstRound[cy.view().me]],
    [ana.view().me, 3, 0],
  ]);

  // Round 2: skipped, nobody scores.
  await playRound([ana, ben, cy], 1);
  ana.send({ type: "skip" });
  const skipped = await ana.waitForView((view) => view.phase === "reveal", "round 2 skipped");
  expect(skipped.reveal!.skipped).toBe(true);
  expect(Object.values(pointsById(skipped))).toEqual([0, 0, 0]);

  // Round 3, the last: both solve on the same stage, worth FINAL_MULTIPLIER times as much.
  await playRound([ana, ben, cy], 2);
  expect(ana.view().round!.multiplier).toBe(CONFIG.FINAL_MULTIPLIER);
  await showStage(ana, LENGTHS_STAGE);
  await crack(ben);
  await crack(cy);
  const lastRound = {
    [ana.view().me]: 0,
    [ben.view().me]: (CONFIG.STAGE_POINTS[LENGTHS_STAGE] + CONFIG.FIRST_BONUS) * CONFIG.FINAL_MULTIPLIER,
    [cy.view().me]: CONFIG.STAGE_POINTS[LENGTHS_STAGE] * CONFIG.FINAL_MULTIPLIER,
  };
  expect(pointsById(await revealAnswer(ana))).toEqual(lastRound);

  const final = await ana.waitForView((view) => view.phase === "final", "the game ends after the last round");
  const totals = (id: string) => firstRound[id] + lastRound[id];
  expect(final.standings!.map((s) => [s.id, s.score, s.rank])).toEqual([
    [ben.view().me, totals(ben.view().me), 1],
    [cy.view().me, totals(cy.view().me), 2],
    [ana.view().me, 0, 3],
  ]);
  // Ben solved first both times, and before Cy in the same round each time: the quickest too.
  expect(final.awards!.map((award) => [award.title, award.playerId])).toEqual([
    ["Quickest Draw", ben.view().me],
    ["First Blood", ben.view().me],
  ]);
  expect(final.awards![1].detail).toBe("first to solve 2×");
  const stageView = await stage.waitForView((view) => view.phase === "final", "the stage screen shows the final");
  expect(stageView.standings).toEqual(final.standings);
  expect(stageView.awards).toEqual(final.awards);
  for (const bot of [ana, ben, cy]) expect(bot.errors, `${bot.name}'s errors`).toEqual([]);
  for (const bot of [ana, ben, cy, stage]) bot.close();
});

test("seats: a kicked player can't come back, hosting is handed over and passes on when the host leaves, a late joiner plays the next round, the host ends the game", async ({ baseURL }) => {
  const [ana, ben, cy] = await seatBots(baseURL!, ["Ana", "Ben", "Cy"]);
  const code = ana.view().code;
  const deeToken = newToken();
  const dee = await joinRoom(baseURL!, code, { name: "Dee", token: deeToken });

  ana.send({ type: "kick", target: dee.view().me });
  await ana.waitForView((view) => view.players.length === 3, "Dee is gone");
  await expect.poll(() => dee.events, { message: "Dee hears he was removed" }).toContainEqual({ type: "kicked", playerId: dee.view().me });
  await expect.poll(() => dee.isOpen(), { message: "Dee's socket is closed" }).toBe(false);
  const deeAgain = await openRoom(baseURL!, code, "Dee");
  deeAgain.send({ type: "join", token: deeToken, name: "Dee", avatar: AVATAR });
  await expect.poll(() => deeAgain.errors.map((error) => error.code), { message: "Dee can't rejoin" }).toEqual(["BANNED"]);
  deeAgain.close();

  ana.send({ type: "host", target: ben.view().me });
  await ben.waitForView((view) => view.hostId === ben.view().me, "Ben hosts");
  ana.send({ type: "start" });
  await expect.poll(() => ana.errors.map((error) => error.code), { message: "Ana no longer hosts" }).toEqual(["NOT_HOST"]);
  ana.errors.length = 0;
  await startGame(ben, [ana, ben, cy]);
  await playRound([ana, ben, cy], 0);

  const eve = await joinRoom(baseURL!, code, { name: "Eve", token: newToken() });
  expect(eve.view().phase).toBe("play");
  expect(eve.view().players.map((player) => [player.name, player.score])).toEqual([["Ana", 0], ["Ben", 0], ["Cy", 0], ["Eve", 0]]);
  cy.close();
  await ana.waitForView((view) => view.players.find((player) => player.name === "Cy")?.connected === false, "Cy left, his seat stays");
  ben.close();
  await ana.waitForView((view) => view.hostId === view.me, "Ana hosts once Ben has left");

  ana.send({ type: "skip" });
  await playRound([ana, eve], 1);
  await showStage(ana, LENGTHS_STAGE);
  await crack(eve);
  await crack(ana);
  await ana.waitForView((view) => view.phase === "reveal", "everyone here solved: the answer");
  ana.send({ type: "end" });
  const final = await ana.waitForView((view) => view.phase === "final", "Ana ends the game");
  const scores = Object.fromEntries(final.players.map((player) => [player.name, player.score]));
  expect(scores).toEqual({ Ana: CONFIG.STAGE_POINTS[LENGTHS_STAGE], Ben: 0, Cy: 0, Eve: CONFIG.STAGE_POINTS[LENGTHS_STAGE] + CONFIG.FIRST_BONUS });
  expect(final.round!.index).toBe(1);
  for (const bot of [ana, eve]) expect(bot.errors, `${bot.name}'s errors`).toEqual([]);
  for (const bot of [ana, eve]) bot.close();
});

test("a reaction reaches the other seats and the stage screen", async ({ baseURL }) => {
  const [ana, ben] = await seatBots(baseURL!, ["Ana", "Ben"]);
  const stage = await openStage(baseURL!, ana.view().code);
  const reaction = { type: "reaction", playerId: ben.view().me, emoji: REACTIONS[1] };
  ben.send({ type: "react", emoji: reaction.emoji });
  await expect.poll(() => ana.events, { message: "Ana sees Ben's reaction" }).toContainEqual(reaction);
  await expect.poll(() => stage.events, { message: "the stage screen shows it" }).toContainEqual(reaction);
  for (const bot of [ana, ben, stage]) bot.close();
});

/** The host sets up UNTIMED_CRACK_GAME and starts; every seat sees the first round's intro. */
async function startGame(host: RoomBot, seats: RoomBot[]) {
  host.send({ type: "settings", ...UNTIMED_CRACK_GAME });
  await host.waitForView((view) => view.settings.speed === UNTIMED_CRACK_GAME.speed && view.settings.packs.join() === KNOWN_PACK && !view.settings.fake, "settings");
  host.send({ type: "start" });
  for (const seat of seats) await seat.waitForView((view) => view.phase === "intro", `${seat.name}: the game starts`);
}

/** Every seat is playing round `index` (0-based), on its first stage. */
async function playRound(seats: RoomBot[], index: number) {
  for (const seat of seats) await seat.waitForView((view) => view.phase === "play" && view.round!.index === index, `${seat.name}: round ${index + 1}`, 30_000);
}

/** The host moves the round on to stage `stage` (0-based) with Next. */
async function showStage(host: RoomBot, stage: number) {
  while (host.view().round!.stage < stage) {
    const next = host.view().round!.stage + 1;
    host.send({ type: "next" });
    await host.waitForView((view) => view.round!.stage === next, `stage ${next + 1}`);
  }
}

/** The bot guesses the one known answer its board shows, and solves. That answer. */
async function crack(bot: RoomBot): Promise<string> {
  const round = await bot.waitForView((view) => view.round!.stage >= LENGTHS_STAGE, `${bot.name} sees word lengths`);
  const answers = answersShowing(round.round!.board, round.round!.stage);
  expect(answers, `${KNOWN_PACK} answers showing ${bot.name}'s board`).toHaveLength(1);
  bot.send({ type: "guess", text: answers[0] });
  await bot.waitForView((view) => view.round!.mySolve !== null, `${bot.name} solves`);
  return answers[0];
}

/** The host moves through the round's remaining stages to its answer. */
async function revealAnswer(host: RoomBot): Promise<View> {
  await showStage(host, CONFIG.STAGES - 1);
  host.send({ type: "next" });
  return host.waitForView((view) => view.phase === "reveal", "the answer");
}

const pointsById = (view: View) => Object.fromEntries(view.reveal!.results.map((result) => [result.id, result.points]));
