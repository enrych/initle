-- #291: a decision on a player's report keeps a short note on why, so later decisions stay consistent. Added, not
-- rebuilt: a column CHECK may name another column of the row.
ALTER TABLE entry_reviews ADD COLUMN decision_note TEXT CHECK (decision_note IS NULL OR (decision IS NOT NULL AND length(decision_note) BETWEEN 1 AND 500));

-- The one decision made before notes: production's only decided report.
UPDATE entry_reviews SET decision_note = 'Chemical element: substances aren''t proper names.'
WHERE initials = 'I' AND entry = 'iodine' AND reason = 'should_count' AND decision = 'rejected' AND decision_note IS NULL;
