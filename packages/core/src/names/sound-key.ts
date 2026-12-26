// The sound-alike key: Double Metaphone (the double-metaphone package), behind this one module so a swap touches one
// place. The importer writes it to name_spellings.sound_key; the server computes it for what a player types.
import { doubleMetaphone } from "double-metaphone";

/** A match key's sound: its primary Double Metaphone code. */
export function soundKey(matchKey: string): string {
  return doubleMetaphone(matchKey)[0];
}
