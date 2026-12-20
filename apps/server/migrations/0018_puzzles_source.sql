-- Where a puzzle came from (#104): 'wikidata:Q<number>' for puzzles made by the import pipeline (tools/import), NULL for
-- the ones written by hand. Lets an import skip what it already added, and trace an update or removal at the source
-- back to its puzzle. One puzzle per source item (puzzles_source).
ALTER TABLE puzzles ADD COLUMN source TEXT CHECK (
  source IS NULL OR (source GLOB 'wikidata:Q[1-9]*' AND substr(source, 11) NOT GLOB '*[^0-9]*')
);
CREATE UNIQUE INDEX puzzles_source ON puzzles(source) WHERE source IS NOT NULL;
