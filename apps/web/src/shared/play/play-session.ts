// A player's side of one timed game: what is in the input, the correction on offer, and what became of every entry
// sent. It knows nothing of the game's transport: the mode playing it (Solo, the Daily, a room) says how an entry is
// checked.
import type { EntryResult, IndexedName } from "@initle/core/client";
import { useRef, useState } from "react";
import { type ExternalStore, createExternalStore, useExternalStore } from "../storage/external-store";

/** An entry as the play screen lists it: a name found, or a quiet mark on one that added nothing. */
export type PlayEntry = ({ kind: "found" } & IndexedName) | { kind: "already-found"; name: string } | { kind: "not-counted"; text: string };

/** A misspelling the server would correct: what was typed, and the name it would count as. */
export type Correction = { typed: string; name: string };

export type PlayState = {
  /** What the input holds. */
  text: string;
  /** An entry is with the server: Enter does nothing until its result is in. */
  isChecking: boolean;
  correction: Correction | null;
  /** Newest first. */
  entries: PlayEntry[];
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

/** `entries`: what the player already entered in this game, newest first: a game resumed after a reload starts with them. */
export function createPlaySession(checkEntry: CheckEntry, entries: PlayEntry[] = []): PlaySession {
  const state = createExternalStore<PlayState>({ text: "", isChecking: false, correction: null, entries });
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

/** A game's play session for the life of the component, re-rendering on every change. `entries`: as for createPlaySession, read once. */
export function usePlaySession(checkEntry: CheckEntry, entries: PlayEntry[] = []): PlayState & Pick<PlaySession, "type" | "submit"> {
  const latestCheckEntry = useRef(checkEntry);
  latestCheckEntry.current = checkEntry;
  const [session] = useState(() => createPlaySession((text, sent) => latestCheckEntry.current(text, sent), entries));
  return { ...useExternalStore(session.state), type: session.type, submit: session.submit };
}

/** The names found, newest first: the game's score is how many. */
export function foundNames(entries: readonly PlayEntry[]): IndexedName[] {
  return entries.flatMap((entry) => (entry.kind === "found" ? [{ nameId: entry.nameId, name: entry.name }] : []));
}

/** What the player typed that didn't count, newest first. */
export function notCountedTexts(entries: readonly PlayEntry[]): string[] {
  return entries.flatMap((entry) => (entry.kind === "not-counted" ? [entry.text] : []));
}

/** What Enter sends now: nothing while an entry is being checked, or when the input is blank. */
function findEntryToSend(state: PlayState): string | null {
  if (state.isChecking) return null;
  if (state.correction) return state.correction.name;
  return state.text.trim() || null;
}

function applyAnswer(state: PlayState, sent: string, answer: EntryResult): PlayState {
  const isInputUntouched = state.text === sent;
  if (answer.result === "too_late") return state;
  if (answer.result === "corrected") return isInputUntouched ? { ...state, correction: { typed: sent, name: answer.name } } : state;
  // Only what was sent is cleared: anything typed while it was being checked stays for the next Enter.
  const text = isInputUntouched ? "" : state.text;
  return { ...state, text, entries: addEntry(state.entries, toPlayEntry(sent, answer)) };
}

function toPlayEntry(sent: string, answer: Exclude<EntryResult, { result: "corrected" | "too_late" }>): PlayEntry {
  if (answer.result === "accepted") return { kind: "found", nameId: answer.nameId, name: answer.name };
  if (answer.result === "already_found") return { kind: "already-found", name: answer.name };
  return { kind: "not-counted", text: sent };
}

/** Newest first. A text that didn't count is marked once, however often it is typed. */
function addEntry(entries: PlayEntry[], entry: PlayEntry): PlayEntry[] {
  const isMarkedAlready = entry.kind === "not-counted" && entries.some((marked) => marked.kind === "not-counted" && marked.text === entry.text);
  return isMarkedAlready ? entries : [entry, ...entries];
}
