// A stand-in for the Wikidata Query Service: a real SPARQL engine (Oxigraph) over a few made-up items in Turtle, so tests
// run the importer's own queries.
import { Store } from "oxigraph";
import type { Query, Row } from "../src/wikidata";

const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
`;

/** A query function over `turtle` (written with the prefixes above), and every query sent to it. */
export function standIn(turtle: string): { query: Query; sent: string[] } {
  const store = new Store();
  store.load(PREFIXES + turtle, { format: "text/turtle" });
  const sent: string[] = [];
  const query: Query = async (sparql) => {
    sent.push(sparql);
    const solutions = store.query(PREFIXES + sparql) as Map<string, { value: string }>[];
    return solutions.map((solution): Row => Object.fromEntries([...solution].map(([name, term]) => [name, { value: term.value }])));
  };
  return { query, sent };
}
