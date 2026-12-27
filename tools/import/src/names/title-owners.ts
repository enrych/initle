// A spelling that is a name's own title, with its article at that title (Wikipedia's primary topic), is that name's:
// another name that has it only as an alias loses it, however well known. South Park's alias "South America" would
// otherwise take the continent's own name, South Park being viewed more.
import { type IndexedName, spellingId } from "./indexed-name";
import { shortNameOf } from "./short-names";

/** The names without the aliases that are another name's primary title, and those aliases: "southamerica (South Park)". */
export function withoutOthersTitles<Name extends IndexedName>(names: readonly Name[], primaryTitled: ReadonlySet<number>): { names: Name[]; taken: string[] } {
  const titles = new Set(names.filter((name) => primaryTitled.has(name.wikidataId)).flatMap((name) => name.spellings.filter((s) => s.spelling === name.name).map(spellingId)));
  const taken: string[] = [];
  const kept = names.map((name) => {
    const isAlias = aliasTest(name);
    const spellings = name.spellings.filter((spelling) => !(isAlias(spelling.spelling) && titles.has(spellingId(spelling))));
    if (spellings.length === name.spellings.length) return name;
    taken.push(...name.spellings.filter((spelling) => !spellings.includes(spelling)).map((spelling) => `${spelling.matchKey} (${name.name})`));
    return { ...name, spellings };
  });
  return { names: kept, taken };
}

/** Whether a spelling's text is one of the name's aliases, not its title or short name. */
function aliasTest(name: IndexedName): (text: string) => boolean {
  const shortName = shortNameOf(name.name, name.details.kind);
  return (text) => text !== name.name && text !== shortName;
}
