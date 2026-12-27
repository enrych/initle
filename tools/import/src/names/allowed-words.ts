// Common words that still count as one name's spelling, by the owner's call: "queen" names nothing else in a game, and
// players mean the band. Without a line here, a word among the most frequent counts only for its own article (Sun).
// Data, not code: add a line and build again.
import type { SpellingOfName } from "./denied-spellings";

export const ALLOWED_WORDS: readonly SpellingOfName[] = [
  { wikidataId: 15862, spelling: "Queen" },
  { wikidataId: 312, spelling: "Apple" },
];
