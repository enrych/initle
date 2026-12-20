import { initialRoom, reduce, type Action, type Item, type ReduceResult, type Room } from "../src";

export const items: Item[] = [
  { id: "a", pack: "idioms", text: "Piece of cake", hint: "Very easy", aliases: [] },
  { id: "b", pack: "idioms", text: "Spill the beans", hint: "Reveal the secret", aliases: [] },
  { id: "c", pack: "idioms", text: "Break the ice", hint: "Ease the awkwardness", aliases: [] },
  { id: "d", pack: "idioms", text: "Bite the bullet", hint: "Be brave", aliases: [] },
];

const WORDS = ["Amber", "Brisk", "Cedar", "Dune", "Ember", "Fable", "Grove", "Harbor", "Ivory", "Juniper", "Kestrel", "Lantern"];
/** Packs as the server loads them from D1 (40 puzzles each); "movies-7" is blocked in family mode. */
export const PUZZLES: Item[] = ["idioms", "movies", "tv"].flatMap((pack, p) =>
  Array.from({ length: 40 }, (_, i) => ({
    id: `${pack}-${i + 1}`,
    pack,
    text: pack === "movies" && i === 6 ? "What the fuck" : `${WORDS[i % 12]} ${WORDS[(i + p + 5) % 12]} ${pack} ${i + 1}`,
    hint: `Clue number ${i + 1}`,
    aliases: [],
  })),
);
/** All puzzles of these packs, as the Room passes them to a race's start. */
export const packItems = (packs: string[]) => PUZZLES.filter((i) => packs.includes(i.pack));

/** Tiny harness: tracks time, dispatches actions, fires ticks. */
export class Sim {
  s: Room = initialRoom();
  t = 0;
  last!: ReduceResult;
  /** Tests only: divides every room timer (TEST_TIME_SCALE on the Worker). */
  timeScale = 1;
  /** The content a race looks its puzzles up in (the server's current copy). */
  content = new Map(PUZZLES.map((i) => [i.id, i]));
  act(a: Action) {
    this.last = reduce(this.s, a, this.t, { timeScale: this.timeScale, puzzle: (id) => this.content.get(id) });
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
