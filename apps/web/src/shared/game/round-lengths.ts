import { ROUND_LENGTHS_MS, type RoundLengthMs, SECOND_MS } from "@initle/core/client";

/** The lengths a timed game may run, by the seconds a picker shows. */
export const ROUND_LENGTH_BY_SECONDS = new Map<number, RoundLengthMs>(ROUND_LENGTHS_MS.map((ms) => [ms / SECOND_MS, ms]));
