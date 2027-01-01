import { initialRoundsRoom, reduceRounds, toRoundsView, type FindOutcome, type NamedEntity, type RoundsAction, type RoundsRoom, type RoundsSettings, type StuckHint } from "../../src";

/** An entity as the names data gives it: named by, or shown as, `alias` (its label unless given). */
export const name = (entityId: number, label: string, alias = label): NamedEntity => ({ entityId, alias, entityClass: "film" });

/** Ids no timestamp or score in these tests can equal, so a leak shows in a serialised view. */
export const NAMES = {
  breakingBad: name(777_001, "Breaking Bad"),
  bigBang: name(777_002, "The Big Bang Theory", "Big Bang"),
  badBoys: name(777_003, "Bad Boys"),
  babyBoom: name(777_004, "Baby Boom"),
  bugsBunny: name(777_005, "Bugs Bunny"),
  spiderMan: name(777_010, "Spider-Man"),
  steveMartin: name(777_011, "Steve Martin"),
  darkKnight: name(777_020, "The Dark Knight"),
  daVinciKid: name(777_021, "The Da Vinci Kid"),
};

/** What a find's typist is told, and nobody else. */
export const told = (to: string, outcome: FindOutcome) => [{ type: "find-result", to, outcome }];

export const INITIALS = ["B B", "S M", "T D K", "R P", "J K R", "M B", "T A J", "S R K", "A B", "C D"];

/** Tiny harness: tracks time and dispatches actions. */
export class RoundsSim {
  s: RoundsRoom = initialRoundsRoom("BCDF");
  t = 0;
  last!: ReturnType<typeof reduceRounds>;
  /** Tests only: divides every room timer (TEST_TIME_SCALE on the Worker). */
  timeScale = 1;
  act(action: RoundsAction) {
    this.last = reduceRounds(this.s, action, this.t, { timeScale: this.timeScale });
    this.s = this.last.state;
    return this.last;
  }
  /** `receivedAt`: when the server got the entry; its index lookup may come back later, at `t`. */
  find(playerId: string, found: NamedEntity, receivedAt = this.t) {
    return this.act({ type: "find", playerId, ...found, receivedAt });
  }
  /** The server's alarm at the round's deadline: it ends the round with the names nobody found. */
  endRound(misses: NamedEntity[] = []) {
    this.toDeadline();
    return this.act({ type: "round-end", misses });
  }
  /** The server's alarm at the reveal's deadline. */
  endReveal() {
    this.toDeadline();
    return this.act({ type: "tick" });
  }
  toDeadline() {
    if (this.s.deadline === null) throw new Error("no deadline in " + this.s.phase);
    this.t = this.s.deadline;
  }
  /** The round being played. */
  get round() {
    if (this.s.phase !== "round") throw new Error("no round is played in " + this.s.phase);
    return this.s.round;
  }
  /** The round being revealed. */
  get revealed() {
    if (this.s.phase !== "reveal") throw new Error("no round is revealed in " + this.s.phase);
    return this.s.round;
  }
  view(me: string | null) {
    return toRoundsView(this.s, me, this.t);
  }
}

/** A room with Ana (p1, the host), Ben (p2) and Cy (p3) in the lobby. */
export function lobby(settings: Partial<RoundsSettings> = {}) {
  const sim = new RoundsSim();
  sim.act({ type: "create", code: "BCDF" });
  for (const [id, player] of [["p1", "Ana"], ["p2", "Ben"], ["p3", "Cy"]] as const)
    sim.act({ type: "join", playerId: id, token: `tok-${id}-xxxx`, name: player, photoUrl: null });
  sim.act({ type: "settings", playerId: "p1", ...settings });
  return sim;
}

/** The stuck hint the server makes for `initials` in these tests. */
export const stuckHintOf = (initials: string): StuckHint => ({ entityClasses: [`class of ${initials}`], shownWithMsLeft: 30_000 });

/** The host `playerId` starts a game on `initials`, as the server would with its draw and their hints. */
export const startAction = (playerId: string, initials: string[]): RoundsAction => ({
  type: "start",
  playerId,
  initials,
  stuckHintsByInitials: Object.fromEntries(initials.map((text) => [text, stuckHintOf(text)])),
});

/** The lobby's game, started: its first round is being played. */
export function playing(settings: Partial<RoundsSettings> = {}) {
  const sim = lobby(settings);
  sim.act(startAction("p1", INITIALS.slice(0, sim.s.settings.roundCount)));
  return sim;
}
