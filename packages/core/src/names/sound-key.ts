// The sound-alike key: Double Metaphone (the double-metaphone package), behind this one module so a swap touches one
// place.
import { doubleMetaphone } from "double-metaphone";

/** A match key's sound: its primary Double Metaphone code. */
export function soundKey(matchKey: string): string {
  return doubleMetaphone(matchKey)[0];
}
