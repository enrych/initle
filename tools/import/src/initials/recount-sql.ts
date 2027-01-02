// The statements recounting initials' well_known_count (@initle/db's recountWellKnownSql), as a batch applies them.
import { initials, recountWellKnownSql, sql } from "@initle/db";
import { statement } from "../sql-literals";

/** Consecutive initials ids, both included. */
export type InitialsSlice = { firstId: number; lastId: number };

/** The statement recounting these initials: what a write to their aliases adds to its batch. */
export function recountInitialsSql(texts: readonly string[]): string {
  const textList = sql.join(
    texts.map((text) => sql`${text}`),
    sql`, `,
  );
  return statement(recountWellKnownSql(sql`${initials.initials} IN (${textList})`));
}

export const recountSliceSql = ({ firstId, lastId }: InitialsSlice): string => statement(recountWellKnownSql(sql`${initials.id} BETWEEN ${firstId} AND ${lastId}`));
