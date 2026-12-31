// The name people use for an entity whose title says more: a place's before its first comma ("Yonkers" of "Yonkers,
// New York"), a company's without its legal form ("Tesla" of "Tesla, Inc."), a club's without its form ("Real Madrid"
// of "Real Madrid CF"). Only for these entity classes: "Crosby, Stills, Nash & Young" isn't "Crosby", nor
// "Monsters, Inc." "Monsters".
import type { EntityClass } from "./entity-classes";
import { withoutClubForm, withoutLegalForm } from "./legal-forms";

const PLACE_CLASSES: ReadonlySet<EntityClass> = new Set(["city", "country", "building", "place"]);
const COMPANY_CLASSES: ReadonlySet<EntityClass> = new Set(["company", "brand"]);
const CLUB_CLASSES: ReadonlySet<EntityClass> = new Set(["team"]);

/** The label's short name, null when its entity class has none or the label is already that name. */
export function shortNameOf(label: string, entityClass: EntityClass): string | null {
  if (PLACE_CLASSES.has(entityClass)) return beforeFirstComma(label);
  if (COMPANY_CLASSES.has(entityClass)) return withoutLegalForm(label);
  if (CLUB_CLASSES.has(entityClass)) return withoutClubForm(label);
  return null;
}

function beforeFirstComma(label: string): string | null {
  const comma = label.indexOf(",");
  return comma > 0 ? label.slice(0, comma).trim() || null : null;
}
