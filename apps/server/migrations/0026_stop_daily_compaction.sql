-- #182: Daily games keep every guess typed; the hourly compaction job (#107) is gone. Rows it already compacted stay
-- as they are ([n, ...]: the words each guess found, the text can't be recovered). The previous Worker, still serving
-- during the deploy, finds no cursor and compacts nothing. The empty job_cursors table is dropped in a later release (#156).
DELETE FROM job_cursors WHERE name = 'compact_daily_results';
