// How hard a game's initials are: each level takes initials by how many well-known names they have, a range the
// owner sets live (apps/server/src/names/game-settings.ts). The player picks levels in Solo, the host in a room, and
// each of the Daily's difficulties names its own.

export const DIFFICULTY_LEVELS = ["easy", "medium", "hard", "impossible"] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const DEFAULT_LEVELS: readonly DifficultyLevel[] = ["easy", "medium"];

/** `levels` each once, in DIFFICULTY_LEVELS' order: how a pick is kept and compared. */
export const orderedLevels = (levels: readonly DifficultyLevel[]): DifficultyLevel[] => DIFFICULTY_LEVELS.filter((level) => levels.includes(level));

/** Whether two picks take the same levels, whatever their order. */
export const isSameLevels = (a: readonly DifficultyLevel[], b: readonly DifficultyLevel[]): boolean => orderedLevels(a).join() === orderedLevels(b).join();

// A pick saved on a device or in a room before the hardest level was renamed may still name it "legendary".
const FORMER_IMPOSSIBLE = "legendary";

/** A level as a pick saved on a device or in a room may hold it: its current name or its former one. */
export type SavedLevel = DifficultyLevel | typeof FORMER_IMPOSSIBLE;

const SAVED_LEVELS: readonly string[] = [...DIFFICULTY_LEVELS, FORMER_IMPOSSIBLE];

export const isSavedLevel = (value: unknown): value is SavedLevel => typeof value === "string" && SAVED_LEVELS.includes(value);

/** A saved pick under the levels' current names. */
export const currentLevels = (saved: readonly SavedLevel[]): DifficultyLevel[] => saved.map((level) => (level === FORMER_IMPOSSIBLE ? "impossible" : level));
