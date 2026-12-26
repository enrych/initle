import { z } from "zod";
import { ROUND_COUNT, ROUND_LENGTHS_MS, type RoundsSettings } from "./settings";

/** The host's settings message on the room socket: either setting, or both. */
export const RoundsSettingsMessage = z.strictObject({
  type: z.literal("settings"),
  roundCount: z.number().int().min(ROUND_COUNT.MIN).max(ROUND_COUNT.MAX).optional(),
  roundMs: z.literal(ROUND_LENGTHS_MS).optional(),
}) satisfies z.ZodType<{ type: "settings" } & Partial<RoundsSettings>>;
export type RoundsSettingsMessage = z.infer<typeof RoundsSettingsMessage>;
