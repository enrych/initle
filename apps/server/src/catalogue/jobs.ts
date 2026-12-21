// The catalogue's part of the hourly job: initials and numbers the database can't compute itself.
import { initials } from "@initle/core";
import { database } from "@initle/db/d1";
import { CATALOGUE } from "./queries";

/** Titles whose initials the job fills per round, and rounds per run. */
const INITIALS_BATCH = 500;
const INITIALS_ROUNDS = 10;
/** Titles the job numbers per round when a bar was lowered, and rounds per run. */
const NUMBER_BATCH = 1_000;
const NUMBER_ROUNDS = 10;

/**
 * The initials (core initials(), the board's rule, which SQL can't express) of the titles that have none yet (a
 * console insert or an answer edit leaves them ''), a batch per round, a few rounds per run. Returns how many it set.
 */
export async function fillInitials(db: D1Database): Promise<number> {
  const orm = database(db);
  let filled = 0;
  // Answers with no initials (the database refuses new ones; an older row could have one): logged, then left out of
  // the next rounds, so they never hold the others up.
  const skipped: string[] = [];
  for (let round = 0; round < INITIALS_ROUNDS; round++) {
    const rows = await CATALOGUE.initialsMissing(orm, INITIALS_BATCH, skipped);
    const computed = rows.map((r) => ({ ...r, initials: initials(r.answer) }));
    for (const r of computed.filter((r) => !r.initials)) {
      console.error(`Puzzle ${r.id} has no initials: its answer has no letters or digits`);
      skipped.push(r.id);
    }
    const withInitials = computed.filter((r) => r.initials);
    if (withInitials.length > 0) filled += (await CATALOGUE.setInitials(orm, withInitials)).meta.changes;
    if (rows.length < INITIALS_BATCH) break;
  }
  return filled;
}

/**
 * Number the titles a lowered bar let in, in random order, so a Solo cycle that serves numbers added since it began,
 * in order, doesn't serve them by popularity. Per pack, in one transaction: the numbers from next_seq on, then the
 * pack's next_seq and count. Returns how many it numbered.
 */
export async function numberAtBar(db: D1Database): Promise<number> {
  let numbered = 0;
  for (let round = 0; round < NUMBER_ROUNDS; round++) {
    const rows = await CATALOGUE.unnumbered(database(db), NUMBER_BATCH);
    const idsByPack = new Map<string, string[]>();
    for (const r of rows) idsByPack.set(r.pack_id, [...(idsByPack.get(r.pack_id) ?? []), r.id]);
    for (const changes of await numberPacks(db, idsByPack)) numbered += changes;
    if (rows.length < NUMBER_BATCH) break;
  }
  return numbered;
}

/** Number each pack's titles and recount the pack, all in one transaction. Returns the titles numbered per pack. */
async function numberPacks(db: D1Database, idsByPack: Map<string, string[]>): Promise<number[]> {
  const orm = database(db);
  const [first, ...rest] = [...idsByPack].flatMap(([pack, ids]) => [CATALOGUE.numberIds(orm, pack, ids), CATALOGUE.numberedCount(orm, pack, ids)]);
  if (!first) return [];
  const results = await orm.batch([first, ...rest]);
  return [...idsByPack].map((_, k) => results[2 * k]!.meta.changes);
}
