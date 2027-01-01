// A pick of levels as a request, a room message or a setting holds it: the one schema each validates with.
import { z } from "zod";
import { DIFFICULTY_LEVELS, type DifficultyLevel, orderedLevels } from "./levels";

/** One level or more, each once; kept in DIFFICULTY_LEVELS' order. */
export const LevelsInput = z
  .array(z.enum(DIFFICULTY_LEVELS))
  .min(1)
  .refine((levels) => new Set(levels).size === levels.length, { message: "Pick each level once." })
  .transform(orderedLevels) satisfies z.ZodType<DifficultyLevel[], DifficultyLevel[]>;
