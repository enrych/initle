// Legal forms of companies and clubs, as the last word of a name: "Spotify AB" is the company's legal name, not what
// anyone calls it, and its initials (S A) would make Spotify a famous "SA" name.
import { matchKey } from "@initle/core";

// Written without dots or case: "S.A." is "sa", "GmbH" is "gmbh".
const LEGAL_FORMS = new Set([
  "ab", "ag", "aktiengesellschaft", "as", "asa", "bv", "co", "corp", "corporation", "gmbh", "inc", "incorporated", "kg",
  "kk", "limited", "llc", "llp", "lp", "ltd", "nv", "oy", "oyj", "plc", "pty", "pvt", "sa", "sarl", "sas", "se", "spa", "srl",
]);
// A football club's: "Real Madrid CF" (Club de Fútbol), "Liverpool F.C.", "Arsenal A.F.C.".
const CLUB_FORMS = new Set(["afc", "cf", "fc"]);

/** Does this name end in a company's legal form ("Siemens AG", "Nestlé S.A.", "Ford Motor Co.")? */
export function endsWithLegalForm(name: string): boolean {
  const words = name.trim().split(/[\s,]+/);
  return words.length > 1 && isFormIn(LEGAL_FORMS, words.at(-1)!);
}

/** The company's name without its legal form: "Tesla" of "Tesla, Inc."; null when it doesn't end in one. */
export const withoutLegalForm = (name: string) => withoutLastWordIn(LEGAL_FORMS, name);

/** The club's name without its form: "Real Madrid" of "Real Madrid CF"; null when it doesn't end in one. */
export const withoutClubForm = (name: string) => withoutLastWordIn(CLUB_FORMS, name);

function withoutLastWordIn(forms: ReadonlySet<string>, name: string): string | null {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || !isFormIn(forms, words.at(-1)!)) return null;
  return words.slice(0, -1).join(" ").replace(/,$/, "") || null;
}

const isFormIn = (forms: ReadonlySet<string>, word: string) => forms.has(matchKey(word.replace(/\./g, "")));
