-- World Cinema and World TV (#148): every film and series the Hollywood, Bollywood and English TV packs don't take, so
-- the full import holds them all. Each has its own bar (#144: only titles at it are played; the rest are Daily 2.0's
-- answers, #135), set from Wikidata in December 2026 so about 1,300 famous titles each are played: films with 25+
-- sitelinks, series with 12+. The 'world' category is a group in the pack picker (core PACK_REGIONS).
INSERT INTO packs (id, name, category, description, sort_order, min_popularity)
VALUES ('worldmovies', 'World Cinema', 'world', 'Great films from every country', 10, 25);
INSERT INTO packs (id, name, category, description, sort_order, min_popularity)
VALUES ('worldtv', 'World TV', 'world', 'Hit series from around the world', 11, 12);
