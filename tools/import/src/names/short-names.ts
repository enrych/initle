// The name people use for a name whose title says more: a place's before its first comma ("Yonkers" of "Yonkers, New
// York"), a company's without its legal form ("Tesla" of "Tesla, Inc."), a club's without its form ("Real Madrid" of
// "Real Madrid CF"). Only for these kinds: "Crosby, Stills, Nash & Young" isn't "Crosby", nor "Monsters, Inc." "Monsters".
import type { NameKind } from "./name-kinds";
import { withoutClubForm, withoutLegalForm } from "./legal-forms";

const PLACE_KINDS: ReadonlySet<NameKind> = new Set(["city", "country", "building", "place"]);
const COMPANY_KINDS: ReadonlySet<NameKind> = new Set(["company", "brand"]);
const CLUB_KINDS: ReadonlySet<NameKind> = new Set(["team"]);

/** The name's short name, null when its kind has none or its title is already that name. */
export function shortNameOf(name: string, kind: NameKind): string | null {
  if (PLACE_KINDS.has(kind)) return beforeFirstComma(name);
  if (COMPANY_KINDS.has(kind)) return withoutLegalForm(name);
  if (CLUB_KINDS.has(kind)) return withoutClubForm(name);
  return null;
}

function beforeFirstComma(name: string): string | null {
  const comma = name.indexOf(",");
  return comma > 0 ? name.slice(0, comma).trim() || null : null;
}
