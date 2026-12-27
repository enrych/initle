// Which English Wikipedia articles are proper names: those whose Wikidata item is an instance of an allowed
// class or of any of its subclasses, and of no denied one. Data, not code: tune here and run build again.
// Kinds (dog, chair, democracy) are classes themselves, not instances of these, so they stay out.

export type NameClass = { id: string; label: string };

/**
 * Classes whose instances are names even when Wikidata also files them as kinds (JavaScript is a subclass of
 * programming language, World War II of war, Christmas of holiday) or under a denied class (a programming language is
 * a language). Only an instance counts this way: a subclass of these ("public holiday") stays a kind.
 */
export const PROPER_NAME_CLASSES: readonly NameClass[] = [
  { id: "Q198", label: "war" },
  { id: "Q178561", label: "battle" },
  { id: "Q1445650", label: "holiday" },
  { id: "Q132241", label: "festival" },
  { id: "Q18608583", label: "recurring sporting event" },
  { id: "Q167170", label: "multi-sport event" },
  { id: "Q9143", label: "programming language" },
  { id: "Q95074", label: "fictional character" },
  { id: "Q3966183", label: "Pokémon species" },
  { id: "Q3895768", label: "fictional location" },
  { id: "Q14623646", label: "fictional organization" },
];

/** One specific person, place, work, brand or product, organisation, team, event or character. */
const OTHER_ALLOWED_CLASSES: readonly NameClass[] = [
  { id: "Q5", label: "human" },
  { id: "Q43229", label: "organization" },
  { id: "Q486972", label: "human settlement" },
  { id: "Q56061", label: "administrative territorial entity" },
  { id: "Q82794", label: "geographic region" },
  { id: "Q271669", label: "landform" },
  { id: "Q15324", label: "body of water" },
  { id: "Q811979", label: "architectural structure" },
  { id: "Q473972", label: "protected area" },
  { id: "Q839954", label: "archaeological site" },
  { id: "Q6999", label: "astronomical object" },
  { id: "Q17537576", label: "creative work" },
  { id: "Q47461344", label: "written work" },
  { id: "Q7397", label: "software" },
  { id: "Q35127", label: "website" },
  { id: "Q431289", label: "brand" },
  { id: "Q10929058", label: "product model" },
  { id: "Q1656682", label: "event" },
  { id: "Q618779", label: "award" },
  { id: "Q11446", label: "ship" },
];

export const ALLOWED_CLASSES: readonly NameClass[] = [...OTHER_ALLOWED_CLASSES, ...PROPER_NAME_CLASSES];

/** Never a name, even when also typed as one of the above: Wikipedia's own pages, and kinds Wikidata files oddly. */
export const DENIED_CLASSES: readonly NameClass[] = [
  { id: "Q17442446", label: "Wikimedia internal item" },
  { id: "Q4167410", label: "Wikimedia disambiguation page" },
  { id: "Q13406463", label: "Wikimedia list article" },
  { id: "Q16521", label: "taxon" },
  { id: "Q113145171", label: "type of chemical entity" },
  { id: "Q7187", label: "gene" },
  { id: "Q8054", label: "protein" },
  { id: "Q112193867", label: "type of disease" },
  { id: "Q4164871", label: "position" },
  { id: "Q41710", label: "ethnic group" },
  { id: "Q34770", label: "language" },
  { id: "Q28640", label: "profession" },
  { id: "Q24017414", label: "second-order class" },
  { id: "Q17524420", label: "aspect of history" },
  { id: "Q74817647", label: "aspect in a geographic region" },
  { id: "Q101352", label: "family name" },
  { id: "Q51031626", label: "sport competition at a multi-sport event" },
  { id: "Q18536594", label: "Olympic sporting event" },
  { id: "Q202444", label: "given name" },
];
