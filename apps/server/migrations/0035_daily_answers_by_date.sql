-- #321: a Daily's reveal lists the names other players found that date, most found first, by the alias most of them
-- typed. This index reads the date's answers grouped by entity and alias without reading other dates, and covers the
-- read (the table's key, player_id included, is in every index of a WITHOUT ROWID table). Additive only.
CREATE INDEX daily_answers_daily_date ON daily_answers(daily_date, entity_id, alias_id);
