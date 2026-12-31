// A spelling that is an entity's own title, with its article at that title (Wikipedia's primary topic), is that
// entity's: another entity that has it only as an alternate name loses it, however well known. South Park's alias
// "South America" would otherwise take the continent's own name, South Park being viewed more.
import { type IndexedEntity, spellingId } from "./indexed-entity";
import { shortNameOf } from "./short-names";

/**
 * The entities without the alternate-name aliases that are another entity's primary title, and those aliases:
 * "southamerica (South Park)". An entity left with no alias isn't written, and is counted in `entitiesLeftOut`.
 */
export function withoutOthersTitles<Entity extends IndexedEntity>(
  entities: readonly Entity[],
  primaryTitled: ReadonlySet<number>,
): { entities: Entity[]; taken: string[]; entitiesLeftOut: number } {
  const titles = new Set(entities.filter((entity) => primaryTitled.has(entity.wikidataId)).flatMap((entity) => entity.aliases.filter((a) => a.alias === entity.label).map(spellingId)));
  const taken: string[] = [];
  const kept = entities.map((entity) => {
    const isAlternate = alternateNameTest(entity);
    const aliases = entity.aliases.filter((alias) => !(isAlternate(alias.alias) && titles.has(spellingId(alias))));
    if (aliases.length === entity.aliases.length) return entity;
    taken.push(...entity.aliases.filter((alias) => !aliases.includes(alias)).map((alias) => `${alias.matchKey} (${entity.label})`));
    return { ...entity, aliases };
  });
  const written = kept.filter((entity) => entity.aliases.length > 0);
  return { entities: written, taken, entitiesLeftOut: kept.length - written.length };
}

/** Whether an alias's text is one of the entity's alternate names, not its label or short name. */
function alternateNameTest(entity: IndexedEntity): (text: string) => boolean {
  const shortName = shortNameOf(entity.label, entity.entityClass);
  return (text) => text !== entity.label && text !== shortName;
}
