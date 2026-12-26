// The sound-alike key: Double Metaphone (the double-metaphone package), behind this one module so a swap touches one
// place. The importer writes it to name_spellings.sound_key; the server computes it for what a player types.
import { doubleMetaphone } from "double-metaphone";

/** A match key's sound: each word's primary Double Metaphone code, joined with no space ("spider man" = "spiderman"). */
export function soundKey(matchKey: string): string {
  return matchKey
    .split(" ")
    .map((word) => doubleMetaphone(word)[0])
    .join("");
}
