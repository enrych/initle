// Legal forms of companies, as the last word of a name: "Spotify AB" is the company's legal name, not what anyone
// calls it, and its initials (S A) would make Spotify a famous "SA" name.
import { matchKey } from "@initle/core";

// Written without dots or case: "S.A." is "sa", "GmbH" is "gmbh".
const LEGAL_FORMS = new Set([
  "ab", "ag", "aktiengesellschaft", "as", "asa", "bv", "co", "corp", "corporation", "gmbh", "inc", "incorporated", "kg",
  "kk", "limited", "llc", "llp", "lp", "ltd", "nv", "oy", "oyj", "plc", "pty", "pvt", "sa", "sarl", "sas", "se", "spa", "srl",
]);

/** Does this name end in a company's legal form ("Siemens AG", "Nestlé S.A.", "Ford Motor Co.")? */
export function endsWithLegalForm(name: string): boolean {
  const words = name.trim().split(/[\s,]+/);
  return words.length > 1 && LEGAL_FORMS.has(matchKey(words.at(-1)!.replace(/\./g, "")));
}
