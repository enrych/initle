-- #351: how many seconds into a round, in every mode, a player with nothing counted is shown the kinds of names that
-- fit. Additive only: a settings row.
INSERT INTO settings (name, value) VALUES ('stuck_hint_delay_seconds', '30');
