-- A title's IMDb id (#165): 'tt<number>', from a source that knows it (TMDB). It keys an imported title Wikidata has no
-- item for (source NULL), so an import can skip what it already added; a title with both keeps both. One puzzle per
-- IMDb id (puzzles_imdb_id). Additive only: a new nullable column and its index.
ALTER TABLE puzzles ADD COLUMN imdb_id TEXT CHECK (
  imdb_id IS NULL OR (imdb_id GLOB 'tt[0-9]*' AND substr(imdb_id, 3) NOT GLOB '*[^0-9]*')
);
CREATE UNIQUE INDEX puzzles_imdb_id ON puzzles(imdb_id) WHERE imdb_id IS NOT NULL;
