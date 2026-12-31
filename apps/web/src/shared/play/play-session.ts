// A player's side of one timed game: what is in the input, the correction on offer, and what became of every entry
// sent. It knows nothing of the game's transport: the mode playing it (Solo, the Daily, a room) says how an entry is
// checked.
import { type EntryResult, matchKey } from "@initle/core/client";
import { useRef, useState } from "react";
import { type ExternalStore, createExternalStore, useExternalStore } from "../storage/external-store";

/** The answers an entry is listed with: a name found, or a quiet mark on one that added nothing. */
type ListedResult = Exclude<EntryResult, { result: "corrected" | "too_late" }>;

/** An entry as the play screen lists it: the text sent, and the server's answer in its own words. */
export type PlayEntry = { text: string } & ListedResult;

/** A misspelling the server would correct: what was typed, and the label it would count as. */
export type Correction = { typed: string; name: string };

/** An entry and the server's answer to it, as the player was shown it. */
export type SentEntryAnswer = { sent: string; answer: EntryResult };

export type PlayState = {
  /** What the input holds. */
  text: string;
  /** An entry is with the server: Enter does nothing until its result is in. */
  isChecking: boolean;
  correction: Correction | null;
  /** Newest first. */
  entries: PlayEntry[];
  /** The last answer shown, kept while the next entry is typed: what a screen reader is told. */
  latestAnswer: SentEntryAnswer | null;
};

/**
 * Sends one entry to the game and resolves with what became of it; rejects when it couldn't be checked. `entries`:
 * the player's entries so far, for a game whose server keeps none of them.
 */
export type CheckEntry = (text: string, entries: readonly PlayEntry[]) => Promise<EntryResult>;

export type PlaySession = {
  state: ExternalStore<PlayState>;
  /** The player changed the input, which dismisses a correction on offer. */
  type(text: string): void;
  /**
   * Enter: sends the correction on offer (put into the input first), else what is typed. Rejects, with the entry
   * still in the input, when it couldn't be checked.
   */
  submit(): Promise<void>;
};

const EMPTY_PLAY: PlayState = { text: "", isChecking: false, correction: null, entries: [], latestAnswer: null };

/** `entries`: what a game picked up again (after a reload) was entered so far, newest first. */
export function createPlaySession(checkEntry: CheckEntry, entries: PlayEntry[] = []): PlaySession {
  const state = createExternalStore({ ...EMPTY_PLAY, entries });
  const change = (next: (current: PlayState) => PlayState) => state.set(next(state.get()));

  return {
    state,
    type: (text) => change((current) => ({ ...current, text, correction: null })),
    async submit() {
      const entry = findEntryToSend(state.get());
      if (entry === null) return;
      change((current) => ({ ...current, text: entry, correction: null, isChecking: true }));
      try {
        const answer = await checkEntry(entry, state.get().entries);
        change((current) => applyAnswer(current, entry, answer));
      } finally {
        change((current) => ({ ...current, isChecking: false }));
      }
    },
  };
}

/** A game's play session for the life of the component, re-rendering on every change; `entries` as createPlaySession. */
export function usePlaySession(checkEntry: CheckEntry, entries: PlayEntry[] = []): PlayState & Pick<PlaySession, "type" | "submit"> {
  const latestCheckEntry = useRef(checkEntry);
  latestCheckEntry.current = checkEntry;
  const [session] = useState(() => createPlaySession((text, sent) => latestCheckEntry.current(text, sent), entries));
  return { ...useExternalStore(session.state), type: session.type, submit: session.submit };
}

export type FoundEntry = Extract<PlayEntry, { result: "accepted" }>;
export type NotCountedEntry = Extract<PlayEntry, { result: "not_counted" }>;

/** The names found, newest first: the game's score is how many. */
export function foundEntries(entries: readonly PlayEntry[]): FoundEntry[] {
  return entries.filter((entry) => entry.result === "accepted");
}

/** What the player typed that didn't count, newest first. */
export function notCountedEntries(entries: readonly PlayEntry[]): NotCountedEntry[] {
  return entries.filter((entry) => entry.result === "not_counted");
}

/** What Enter sends now: nothing while an entry is being checked, or when the input is blank. */
function findEntryToSend(state: PlayState): string | null {
  if (state.isChecking) return null;
  if (state.correction) return state.correction.name;
  return state.text.trim() || null;
}

function applyAnswer(state: PlayState, sent: string, answer: EntryResult): PlayState {
  const isInputUntouched = state.text === sent;
  const latestAnswer = { sent, answer };
  if (answer.result === "too_late") return { ...state, latestAnswer };
  if (answer.result === "corrected") return isInputUntouched ? { ...state, correction: { typed: sent, name: answer.name }, latestAnswer } : state;
  // Only what was sent is cleared: anything typed while it was being checked stays for the next Enter.
  const text = isInputUntouched ? "" : state.text;
  return { ...state, text, entries: addEntry(state.entries, { text: sent, ...answer }), latestAnswer };
}

/** Newest first. A mark, on an entry that added nothing, is kept once per match key: typed again, it moves to the top. */
function addEntry(entries: PlayEntry[], entry: PlayEntry): PlayEntry[] {
  if (!isMark(entry)) return [entry, ...entries];
  const key = matchKey(entry.text);
  return [entry, ...entries.filter((listed) => !isMark(listed) || matchKey(listed.text) !== key)];
}

const isMark = (entry: PlayEntry) => entry.result !== "accepted";
