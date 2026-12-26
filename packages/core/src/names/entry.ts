// What a player may send as an entry: the one schema every input, route and socket that takes an entry validates
// with, and the server's check applies again.
import { z } from "zod";

/**
 * The most characters an entry may have: no name typed in a round is longer, and the server's work on an entry grows
 * with its length.
 */
export const ENTRY_MAX_LENGTH = 80;

/** An entry's text as the server takes it: trimmed, 1 to ENTRY_MAX_LENGTH characters. */
export const EntryText = z.string().trim().min(1).max(ENTRY_MAX_LENGTH);
