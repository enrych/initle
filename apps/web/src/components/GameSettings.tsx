import { CONFIG, RACE, SPEED_PRESETS, TIMER_LIMITS, type PackSummary, type Speed, type Timers, type View } from "@initle/core/client";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { raceLength } from "../screens/Race";
import { PackPicker } from "./PackPicker";
import { toast } from "./Toasts";
import { Toggle, ROUND_META } from "./ui";

let packCache: PackSummary[] | null = null;

export function usePacks() {
  const [packs, setPacks] = useState<PackSummary[]>(packCache ?? []);
  useEffect(() => {
    if (packCache) return;
    api
      .packs()
      .then((r) => {
        packCache = r.packs;
        setPacks(r.packs);
      })
      .catch(() => {});
  }, []);
  return packs;
}

type Send = (msg: Record<string, unknown> & { type: "settings" }) => void;

const SPEEDS: { id: Exclude<Speed, "custom">; label: string; hint: string }[] = [
  { id: "relaxed", label: "Relaxed", hint: "16s per hint" },
  { id: "normal", label: "Normal", hint: "11s per hint" },
  { id: "fast", label: "Fast", hint: "7s per hint" },
  { id: "untimed", label: "No timer", hint: "Host moves on" },
];

const TIMER_ROWS: { key: keyof Timers; label: string; hint: string }[] = [
  { key: "stageMs", label: "Time between hints", hint: "Crack it: how often a new hint appears" },
  { key: "voteMs", label: "Voting", hint: "Fake it: time to vote" },
];

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section>
      <h3 className="mb-2 font-display text-xl">{title}</h3>
      {children}
      {note && <p className="mt-1.5 text-xs font-bold text-muted">{note}</p>}
    </section>
  );
}

/** Every room setting in one place. Used in the lobby and, for the host, in the middle of a game. */
export function GameSettings({ view, send, canEdit }: { view: View; send: Send; canEdit: boolean }) {
  const builtIn = usePacks();
  const st = view.settings;
  const inGame = view.phase !== "lobby";
  const race = st.mode === "race";
  const [showCustom, setShowCustom] = useState(st.speed === "custom");

  const playedRounds = view.round ? view.round.index + 1 : 0;
  const minRounds = Math.max(CONFIG.ROUNDS_MIN, playedRounds);

  const setPacks = (next: string[]) => {
    if (next.length === 0) return toast("Keep at least one pack", "bad");
    if (next.length > CONFIG.MAX_PACKS) return toast(`Up to ${CONFIG.MAX_PACKS} packs`, "bad");
    send({ type: "settings", packs: next });
  };

  const toggleType = (t: "crack" | "fake") => {
    const next = { crack: st.crack, fake: st.fake, [t]: !st[t] };
    if (!next.crack && !next.fake) return toast("Keep at least one round type", "bad");
    send({ type: "settings", [t]: !st[t] });
  };

  return (
    <div className={cn("space-y-6", !canEdit && "pointer-events-none select-none")} aria-disabled={!canEdit}>
      {inGame && canEdit && (
        <p className="rounded-xl border-2 border-outline bg-set px-3 py-2 text-sm font-extrabold text-outline">Changes apply from the next round. Timers apply from the next phase.</p>
      )}

      {!inGame && (
        <Section title="Mode" note={race ? "Same puzzles for everyone, one clock. Most solved wins." : "Rounds of Crack it and Fake it, scored together."}>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Mode">
            {(
              [
                ["party", "🎉", "Party game"],
                ["race", "🏁", "Race"],
              ] as const
            ).map(([id, emoji, label]) => {
              const on = st.mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => send({ type: "settings", mode: id })}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-2xl border-[3px] border-outline px-2 py-3 font-display text-lg transition",
                    on ? "-translate-y-0.5 bg-set text-outline shadow-[0_4px_0_var(--color-outline)]" : "bg-bg-deep text-muted",
                  )}
                >
                  <span className="text-2xl" aria-hidden>
                    {emoji}
                  </span>
                  {label}
                </button>
              );
            })}
          </div>
        </Section>
      )}

      {race && (
        <Section title="Time">
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Race time">
            {RACE.DURATIONS.map((ms) => {
              const on = st.raceMs === ms;
              return (
                <button
                  key={ms}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => send({ type: "settings", raceMs: ms })}
                  className={cn(
                    "h-12 rounded-2xl border-[3px] border-outline font-display text-xl transition",
                    on ? "-translate-y-0.5 bg-set text-outline shadow-[0_4px_0_var(--color-outline)]" : "bg-bg-deep text-muted",
                  )}
                >
                  {raceLength(ms)}
                </button>
              );
            })}
          </div>
        </Section>
      )}

      {!race && (
        <>
          <Section title="Round types">
            <div className="grid grid-cols-2 gap-2">
              {(["crack", "fake"] as const).map((t) => {
                const on = st[t];
                const m = ROUND_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleType(t)}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-2xl border-[3px] border-outline px-2 py-3 font-display text-lg transition",
                      on ? cn(m.bg, "text-white", "shadow-[0_4px_0_var(--color-outline)] -translate-y-0.5") : "bg-bg-deep text-muted line-through decoration-2",
                    )}
                  >
                    <span className="text-2xl no-underline" aria-hidden>
                      {m.emoji}
                    </span>
                    {m.label.replace("!", "")}
                  </button>
                );
              })}
            </div>
          </Section>

          <Section
            title="Speed"
            note={st.speed === "custom" ? "Custom timers" : st.speed === "untimed" ? "No timers: the host taps Next for the next hint and to close voting." : undefined}
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Speed">
              {SPEEDS.map((s) => {
                const on = st.speed === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setShowCustom(false);
                      send({ type: "settings", speed: s.id });
                    }}
                    className={cn(
                      "rounded-2xl border-[3px] border-outline px-2 py-2.5 transition",
                      on ? "-translate-y-0.5 bg-set text-outline shadow-[0_4px_0_var(--color-outline)]" : "bg-bg-deep text-muted",
                    )}
                  >
                    <span className="block font-display text-lg">{s.label}</span>
                    <span className="block text-xs font-bold opacity-80">{s.hint}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => setShowCustom((v) => !v)} hidden={st.speed === "untimed"} className="mt-2 text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
              {showCustom ? "Hide custom timers" : "Custom timers…"}
            </button>
            {showCustom && st.speed !== "untimed" && (
              <div className="mt-3 space-y-3 rounded-2xl bg-bg-deep p-3">
                {TIMER_ROWS.map((row) => {
                  const [lo, hi] = TIMER_LIMITS[row.key];
                  const value = st.timers[row.key];
                  return (
                    <label key={row.key} className="block">
                      <span className="flex items-baseline justify-between">
                        <span className="font-extrabold">{row.label}</span>
                        <span className="font-display text-lg tabular-nums">{Math.round(value / 1000)}s</span>
                      </span>
                      <input
                        type="range"
                        min={lo / 1000}
                        max={hi / 1000}
                        step={1}
                        value={Math.round(value / 1000)}
                        onChange={(e) => send({ type: "settings", timers: { [row.key]: Number(e.target.value) * 1000 } })}
                        className="mt-1 w-full accent-[var(--color-set)]"
                        aria-label={`${row.label} in seconds`}
                      />
                      <span className="text-xs font-bold text-muted">{row.hint}</span>
                    </label>
                  );
                })}
                <p className="text-xs font-bold text-muted">Presets: Relaxed {SPEED_PRESETS.relaxed.stageMs / 1000}s · Normal {SPEED_PRESETS.normal.stageMs / 1000}s · Fast {SPEED_PRESETS.fast.stageMs / 1000}s per hint.</p>
              </div>
            )}
          </Section>

          <Section title="Rounds" note={inGame ? `${playedRounds} played so far` : undefined}>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="btn3d h-12 w-12 rounded-2xl bg-surface-2 font-display text-2xl"
                disabled={st.rounds <= minRounds}
                onClick={() => send({ type: "settings", rounds: st.rounds - 1 })}
                aria-label="Fewer rounds"
              >
                −
              </button>
              <span className="w-16 text-center font-display text-4xl tabular-nums" aria-live="polite">
                {st.rounds}
              </span>
              <button
                type="button"
                className="btn3d h-12 w-12 rounded-2xl bg-surface-2 font-display text-2xl"
                disabled={st.rounds >= CONFIG.ROUNDS_MAX}
                onClick={() => send({ type: "settings", rounds: st.rounds + 1 })}
                aria-label="More rounds"
              >
                +
              </button>
              <div className="ml-auto flex gap-1">
                {[5, 8, 12].map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={n < minRounds}
                    onClick={() => send({ type: "settings", rounds: n })}
                    className={cn("rounded-xl border-2 border-outline px-2.5 py-1 font-display", st.rounds === n ? "bg-set text-outline" : "bg-bg-deep text-muted")}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </Section>

        </>
      )}

      <Section title="Packs" note={inGame ? "New packs are used for the rounds still to come." : undefined}>
        <PackPicker packs={builtIn} selected={st.packs} onChange={setPacks} readOnly={!canEdit} />
      </Section>

      <Toggle label="Family mode" description="Filter rude words in answers" checked={st.family} disabled={!canEdit} onChange={(family) => send({ type: "settings", family })} />
    </div>
  );
}
