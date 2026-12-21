import { CONFIG } from "../config";
import { finishGame } from "../room-state/finish";
import type { PhaseClock } from "../room-state/phase-clock";
import { settingDeadline } from "../room-state/phase-clock";
import { connectedIds } from "../room-state/seats";
import { mulberry32, shuffle } from "../random";
import { isLastStage } from "../stages";
import { phraseKey, stripDiacritics, wordTokens } from "../text";
import type { FakeOption, Item, Room, RoundState, RoundType } from "../types";
import { planGame } from "./plan";
import { revealRound } from "./scoring";

/** Fakes are typed on a phone against the clock: Fake rounds prefer answers of this many words or fewer. */
const FAKE_MAX_WORDS = 5;

/** Mixed into the room seed per round, so each round's options are shuffled differently. */
const OPTION_SHUFFLE_PRIME = 7919;

export function beginRounds(room: Room, now: number, clock: PhaseClock): void {
  room.plan = planGame(room);
  room.round = null;
  startNextRound(room, now, clock);
}

/** The next planned round's intro, or the end of the game when the plan or the puzzles run out. */
export function startNextRound(room: Room, now: number, clock: PhaseClock): void {
  const index = room.round ? room.round.index + 1 : 0;
  const type = room.plan[index];
  if (!type) return finishGame(room);
  const item = takeRoundPuzzle(room.pool, type);
  if (!item) return finishGame(room);
  const isLastRound = index === room.plan.length - 1;
  room.round = newRound(index, type, item, clock.after(now, CONFIG.INTRO_MS), isLastRound);
  room.phase = "intro";
  room.deadline = clock.after(now, CONFIG.INTRO_MS);
}

/** Take the round's puzzle out of the pool: the next one, or for a Fake round the next short one if there is any. */
function takeRoundPuzzle(pool: Item[], type: RoundType): Item | null {
  if (type !== "fake") return pool.shift() ?? null;
  const short = pool.findIndex((item) => wordTokens(item.text).length <= FAKE_MAX_WORDS);
  return (short >= 0 ? pool.splice(short, 1)[0] : pool.shift()) ?? null;
}

function newRound(index: number, type: RoundType, item: Item, startedAt: number, isLastRound: boolean): RoundState {
  return {
    index,
    type,
    item,
    startedAt,
    stage: 0,
    multiplier: isLastRound ? CONFIG.FINAL_MULTIPLIER : 1,
    locked: {},
    solves: {},
    fakes: {},
    options: null,
    votes: {},
    awarded: null,
    skipped: false,
  };
}

/** The intro is over: a Crack round starts its first stage, a Fake round starts writing (never timed). */
export function endIntro(room: Room, at: number, clock: PhaseClock): void {
  const round = room.round!;
  round.startedAt = at;
  if (round.type === "fake") {
    room.phase = "write";
    room.deadline = null;
    return;
  }
  room.phase = "play";
  round.stage = 0;
  room.deadline = settingDeadline(room, at, room.settings.timers.stageMs, clock);
}

/** A Crack round's stage timer ran out: show the next stage, or the answer after the last one. */
export function nextStageOrReveal(room: Room, at: number, clock: PhaseClock): void {
  const round = room.round!;
  if (isLastStage(round.stage)) return revealRound(room, at, clock);
  round.stage++;
  room.deadline = settingDeadline(room, at, room.settings.timers.stageMs, clock);
}

/** The reveal is over: the scoreboard, or the end of the game after the last round. */
export function endReveal(room: Room, at: number, clock: PhaseClock): void {
  if (room.round!.index >= room.plan.length - 1) return finishGame(room);
  room.phase = "scoreboard";
  room.deadline = clock.after(at, CONFIG.SCOREBOARD_MS);
}

/** Writing is over: vote on the fakes and the real answer, shuffled; with no fakes, straight to the reveal. */
export function openVoting(room: Room, now: number, clock: PhaseClock): void {
  const round = room.round!;
  const fakes = mergedFakes(room, round);
  if (fakes.length === 0) return revealRound(room, now, clock);
  const real: FakeOption = { id: "", text: optionDisplay(round.item.text), authors: [], real: true, hidden: false };
  const shuffled = shuffle([...fakes, real], mulberry32(room.seed + round.index * OPTION_SHUFFLE_PRIME));
  round.options = shuffled.map((option, i) => ({ ...option, id: `o${i}` }));
  room.phase = "vote";
  room.deadline = settingDeadline(room, now, room.settings.timers.voteMs, clock);
}

/** One option per distinct fake (in seat order), credited to everyone who wrote it. */
function mergedFakes(room: Room, round: RoundState): FakeOption[] {
  const byPhrase = new Map<string, FakeOption>();
  for (const id of room.order) {
    const text = round.fakes[id];
    if (!text) continue;
    // Backstop: the real answer is turned away on submit, but never let it become a second "real" option.
    if (isRealAnswer(round.item, text)) continue;
    const key = phraseKey(text);
    const existing = byPhrase.get(key);
    if (existing) existing.authors.push(id);
    else byPhrase.set(key, { id: "", text: optionDisplay(text), authors: [id], real: false, hidden: false });
  }
  return [...byPhrase.values()];
}

/** Same casing and punctuation for every Fake option, so the real one can't be spotted by its formatting. */
export function optionDisplay(text: string): string {
  return stripDiacritics(text)
    .replace(/[^A-Za-z0-9' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

/** The fake is the answer itself (or one of its accepted spellings). Near-misses are fair game. */
export function isRealAnswer(item: Item, text: string): boolean {
  const key = phraseKey(text);
  return [item.text, ...item.aliases].some((answer) => phraseKey(answer) === key);
}

/** End the current phase early once everyone who can act has acted. */
export function endPhaseIfAllActed(room: Room, now: number, clock: PhaseClock): void {
  const round = room.round;
  if (!round) return;
  const present = connectedIds(room);
  if (present.length === 0) return;
  if (room.phase === "play" && present.every((id) => round.solves[id])) revealRound(room, now, clock);
  else if (room.phase === "write" && present.every((id) => round.fakes[id])) openVoting(room, now, clock);
  else if (room.phase === "vote" && round.options && haveAllVoted(present, round)) revealRound(room, now, clock);
}

/** Everyone present who has an option to vote for has voted (and someone could). */
function haveAllVoted(present: string[], round: RoundState): boolean {
  const options = round.options!;
  const voters = present.filter((id) => options.some((option) => !option.hidden && !option.authors.includes(id)));
  return voters.length > 0 && voters.every((id) => round.votes[id]);
}
