import { initialRoom, reduce, type Action, type Item, type ReduceResult, type Room } from "../src";

export const items: Item[] = [
  { id: "a", pack: "idioms", text: "Piece of cake", hint: "Very easy", aliases: [] },
  { id: "b", pack: "idioms", text: "Spill the beans", hint: "Reveal the secret", aliases: [] },
  { id: "c", pack: "idioms", text: "Break the ice", hint: "Ease the awkwardness", aliases: [] },
  { id: "d", pack: "idioms", text: "Bite the bullet", hint: "Be brave", aliases: [] },
];

/** Tiny harness: tracks time, dispatches actions, fires ticks. */
export class Sim {
  s: Room = initialRoom();
  t = 0;
  last!: ReduceResult;
  /** Tests only: divides every room timer (TEST_TIME_SCALE on the Worker). */
  timeScale = 1;
  act(a: Action) {
    this.last = reduce(this.s, a, this.t, { timeScale: this.timeScale });
    this.s = this.last.state;
    return this.last;
  }
  wait(ms: number) {
    this.t += ms;
    this.act({ type: "tick" });
  }
  /** Jump to the current deadline. */
  next() {
    if (this.s.deadline === null) throw new Error("no deadline in " + this.s.phase);
    this.t = this.s.deadline;
    this.act({ type: "tick" });
  }
}

export function lobby(settings: Partial<Room["settings"]> = {}) {
  const sim = new Sim();
  sim.act({ type: "create", code: "BCDF" });
  for (const [id, name] of [["p1", "Ana"], ["p2", "Ben"], ["p3", "Cy"]] as const)
    sim.act({ type: "join", playerId: id, token: `tok-${id}-xxxx`, name, avatar: "🦊" });
  sim.act({ type: "settings", playerId: "p1", ...settings });
  return sim;
}
