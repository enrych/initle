-- Pruning the review queue (#209): the hourly job removes entries typed once and not since, so the queue holds what
-- players keep typing and not every typo ever made.
--
-- Expand only: one new index on a table of this release.

-- The entries the job may remove, by when they were typed: it reads the oldest of them and none it keeps. A row
-- leaves this index when it is typed again. Reports are never in it: only a ruling settles a report.
CREATE INDEX entry_reviews_one_offs ON entry_reviews(last_at) WHERE count = 1 AND kind IN ('corrected', 'not_counted');
