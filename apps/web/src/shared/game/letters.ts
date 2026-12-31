// The letters a game's initials may have: those the server offers, and the player's last pick of them (in Solo, or as
// a room's host), kept on this device.
import { type LettersRange, clampLetters } from "@initle/core/client";
import { useEffect, useState } from "react";
import { api } from "../api/api";
import { store } from "../storage/storage";
import { errorMessage } from "../ui/errorMessage";
import { toast } from "../ui/Toasts";

const LETTERS_KEY = "initle:letters";
const LETTERS_NOT_LOADED = "Couldn't load the letters to pick from. Try again.";

/**
 * The letters the server offers: undefined until they arrive (or when they couldn't be loaded, which a toast says),
 * null while no initials are playable.
 */
export function useOfferedLetters(): LettersRange | null | undefined {
  const [offered, setOffered] = useState<LettersRange | null | undefined>(undefined);
  useEffect(() => {
    let isCurrent = true;
    api
      .offeredLetters()
      .then((answer) => isCurrent && setOffered(answer.offered))
      .catch((e: unknown) => isCurrent && toast(errorMessage(e, LETTERS_NOT_LOADED), "bad"));
    return () => {
      isCurrent = false;
    };
  }, []);
  return offered;
}

/** The pick to start from within `offered`: the player's last, brought within it, or every letter offered before their first. */
export function startingLetters(offered: LettersRange): LettersRange {
  const last = loadLastLetters();
  return last ? clampLetters(last, offered) : offered;
}

export const saveLastLetters = (letters: LettersRange) => store.set(LETTERS_KEY, letters);

/** The player's last pick; null before their first, or when what is kept isn't a pick. */
function loadLastLetters(): LettersRange | null {
  const kept = store.get<unknown>(LETTERS_KEY, null);
  return isLettersRange(kept) ? kept : null;
}

const isLettersRange = (value: unknown): value is LettersRange =>
  typeof value === "object" && value !== null && Number.isInteger((value as LettersRange).min) && Number.isInteger((value as LettersRange).max);
