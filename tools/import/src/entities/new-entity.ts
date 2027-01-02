// The entity an owner adds by hand, from --label, --class and --description, checked against the database it goes to.
import { matchKey } from "@initle/core";
import { QueryBuilder, and, desc, entities, eq, inArray, initials, liveEntities, liveEntityAliases } from "@initle/db";
import { type Database, readRows } from "../d1";
import { type NewEntity, entityClassOf, requireSpellings } from "./manual-entity-sql";

/** The flags a new entity is given by, as typed. */
export type NewEntityFlags = { label: string | undefined; class: string | undefined; description: string | undefined };

/** The live entity a name already counts as, under one of its initials. */
export type NameOwner = { id: number; label: string; initials: string };

/** The entity the flags name, refused when its label is already a live alias, with the id after the last entity's. */
export async function readNewEntity(flags: NewEntityFlags, db: Database): Promise<NewEntity> {
  const label = flags.label?.trim();
  if (!label) throw new Error("--label: the name as it should be written.");
  const entityClass = entityClassOf(flags.class);
  requireNewName(label, await readNameOwners(label, db));
  return { id: await readNextEntityId(db), label, entityClass, description: flags.description?.trim() || null };
}

async function readNameOwners(label: string, db: Database): Promise<NameOwner[]> {
  const initialsReadings = requireSpellings(label).map((spelling) => spelling.initials);
  const query = new QueryBuilder()
    .select({ id: liveEntities.id, label: liveEntities.label, initials: initials.initials })
    .from(liveEntityAliases)
    .innerJoin(initials, eq(initials.id, liveEntityAliases.initials_id))
    .innerJoin(liveEntities, eq(liveEntities.id, liveEntityAliases.entity_id))
    .where(and(eq(liveEntityAliases.match_key, matchKey(label)), inArray(initials.initials, initialsReadings)));
  return readRows<NameOwner>(query, db);
}

export function requireNewName(label: string, owners: readonly NameOwner[]): void {
  const [owner] = owners;
  if (owner) throw new Error(`"${label}" already counts under ${owner.initials} as entity ${owner.id} ("${owner.label}").`);
}

async function readNextEntityId(db: Database): Promise<number> {
  const [last] = await readRows<{ id: number }>(new QueryBuilder().select({ id: entities.id }).from(entities).orderBy(desc(entities.id)).limit(1), db);
  return (last?.id ?? 0) + 1;
}
