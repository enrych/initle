import { Board } from "./Board";

const EXAMPLE = { initials: "B B", names: "Breaking Bad, Big Ben, Bugs Bunny…" };

// TODO(#196): the full rules (proper names only, which characters count).
export function HowToPlay() {
  return (
    <div className="space-y-5 text-[15px] leading-relaxed">
      <p className="text-muted">
        Every game shows a set of <b className="text-ink">initials</b>. Name as many proper names as you can that fit them before the time runs out.
      </p>
      <div className="space-y-3 rounded-2xl bg-bg-deep p-4 text-center">
        <Board initials={EXAMPLE.initials} size="sm" />
        <p className="text-sm text-muted">{EXAMPLE.names}</p>
      </div>
      <section className="panel-sm p-4 text-sm text-muted">
        <b className="text-ink">In a room:</b> a name scores 1 point, plus 1 for every player in the round who missed it.
      </section>
    </div>
  );
}
