// initials.well_known_count, the one definition of it: the live entities of at least well_known_min_views views with a
// live alias under the initials, each once however many aliases it has there.
import { type SQL, sql } from "drizzle-orm";
import { entities, initials, settings } from "./schema";

/** The setting an entity's views are measured against to be well known. */
export const WELL_KNOWN_MIN_VIEWS_SETTING = "well_known_min_views";

/**
 * One statement bringing well_known_count up to date for the initials `initialsWhere` selects (a condition on
 * `initials`), with the setting as it is when it runs. Writes only the rows whose count changed. It reads every live
 * alias under those initials, so a caller keeps a statement to a bounded number of them.
 */
export function recountWellKnownSql(initialsWhere: SQL): SQL {
  const minViews = sql`(SELECT ${settings.value} ->> '$' FROM ${settings} WHERE ${settings.name} = ${WELL_KNOWN_MIN_VIEWS_SETTING})`;
  const wellKnownUnder = words(
    sql`(SELECT COUNT(DISTINCT a.entity_id) FROM live_entity_aliases a JOIN ${entities} e ON e.id = a.entity_id`,
    sql`WHERE a.initials_id = ${initials.id} AND e.wikipedia_views >= ${minViews})`,
  );
  // MATERIALIZED: inlined, SQLite would count each initials twice, once for the SET and once for the comparison.
  return words(
    sql`WITH counted AS MATERIALIZED (SELECT ${initials.id} AS id, ${wellKnownUnder} AS n FROM ${initials} WHERE ${initialsWhere})`,
    sql`UPDATE ${initials} SET well_known_count = counted.n FROM counted WHERE ${initials.id} = counted.id AND ${initials.well_known_count} <> counted.n`,
  );
}

/** Parts of one statement, a space between: it stays on one line, as a seed file loaded line by line needs. */
const words = (...parts: SQL[]) => sql.join(parts, sql.raw(" "));
