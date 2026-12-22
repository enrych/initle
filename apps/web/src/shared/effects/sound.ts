import { createExternalStore } from "../storage/external-store";
import { store } from "../storage/storage";

const MUTED_KEY = "initle:muted";

const muted = createExternalStore(store.get<boolean>(MUTED_KEY, false));
let context: AudioContext | null = null;

export const sound = {
  get muted() {
    return muted.get();
  },
  setMuted(value: boolean) {
    store.set(MUTED_KEY, value);
    muted.set(value);
  },
  subscribe(listener: (muted: boolean) => void) {
    return muted.subscribe(() => listener(muted.get()));
  },
};

function audio(): AudioContext | null {
  if (muted.get()) return null;
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume();
    return context;
  } catch {
    // No Web Audio here: play silently.
    return null;
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", gain = 0.12) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + start;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function vibrate(pattern: number | number[]) {
  if (muted.get()) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Some browsers throw before the first user gesture: no buzz then.
  }
}

/** Synthesised sound effects: no audio files to load. */
export const sfx = {
  tap: () => tone(660, 0, 0.06, "triangle", 0.06),
  lock: () => {
    tone(523, 0, 0.1, "triangle");
    tone(784, 0.07, 0.14, "triangle");
    vibrate(20);
  },
  miss: () => {
    tone(220, 0, 0.14, "sawtooth", 0.05);
    vibrate([10, 40, 10]);
  },
  solve: () => {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.22, "triangle"));
    vibrate([30, 30, 60]);
  },
  stage: () => tone(440, 0, 0.08, "sine", 0.07),
  tick: () => tone(880, 0, 0.04, "square", 0.03),
  reveal: () => {
    tone(392, 0, 0.18, "triangle");
    tone(587, 0.12, 0.3, "triangle");
  },
  fanfare: () => [523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, "triangle", 0.1)),
  join: () => tone(740, 0, 0.08, "sine", 0.06),
};
