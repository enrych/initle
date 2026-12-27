// Kept apart from the entry schema (entry.ts) so the browser can read it without bundling zod.

/**
 * The most characters an entry may have: no name typed in a round is longer, and the server's work on an entry grows
 * with its length.
 */
export const ENTRY_MAX_LENGTH = 80;
