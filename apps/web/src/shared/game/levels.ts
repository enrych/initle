// The difficulty levels a game's initials are drawn from: the player's last pick (in Solo, or as a room's host), kept
// on this device.
import { DEFAULT_LEVELS, DIFFICULTY_LEVELS, type DifficultyLevel, orderedLevels } from "@initle/core/client";
import { store } from "../storage/storage";

const LEVELS_KEY = "initle:levels";
/** Where the letters picker, before levels, kept the player's last pick. */
const OLD_LETTERS_KEY = "initle:letters";

export const LEVEL_LABELS: Record<DifficultyLevel, string> = { easy: "Easy", medium: "Medium", hard: "Hard", legendary: "Legendary" };

/** The player's last pick, or the default levels before their first (or when what is kept isn't a pick). */
export function loadLastLevels(): DifficultyLevel[] {
  const kept = store.get<unknown>(LEVELS_KEY, null);
  return isLevelsPick(kept) ? orderedLevels(kept) : [...DEFAULT_LEVELS];
}

export const saveLastLevels = (levels: readonly DifficultyLevel[]) => store.set(LEVELS_KEY, levels);

/** At startup: drop the letters pick kept before levels. This can go once every device has opened a build that has it. */
export const forgetLastLetters = () => store.remove(OLD_LETTERS_KEY);

const isLevelsPick = (value: unknown): value is DifficultyLevel[] =>
  Array.isArray(value) && value.length > 0 && value.every((level) => DIFFICULTY_LEVELS.includes(level as DifficultyLevel));
