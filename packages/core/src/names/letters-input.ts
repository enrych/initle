// A pick of letters as a request or a room message sends it: the one schema both validate with.
import { z } from "zod";
import { type LettersRange, PICKABLE_LETTERS } from "./letters";

const Length = z.number().int().min(PICKABLE_LETTERS.min).max(PICKABLE_LETTERS.max);

/** From PICKABLE_LETTERS' fewest to its most, the fewest no more than the most. */
export const LettersInput = z
  .strictObject({ min: Length, max: Length })
  .refine((letters) => letters.min <= letters.max, { message: "The fewest letters can't be more than the most." }) satisfies z.ZodType<LettersRange>;
