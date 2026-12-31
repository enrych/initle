// The schema as the migrations leave it. The tables of the game before 2.0 (daily_results, job_cursors, packs,
// puzzles, solo_progress) and feedback, now only emailed, stay until one release after the switch (#156): nothing
// reads or writes them.
import { describe, expect, it } from "vitest";
import { count, db, makePlayer } from "./helpers";

const all = async <T>(sql: string) => (await db.prepare(sql).all<T>()).results;
const refused = async (sql: string, ...binds: unknown[]) => expect(db.prepare(sql).bind(...binds).run()).rejects.toThrow();

describe("schema (#94)", () => {
  it("has the target tables, every one STRICT, and none of the dropped ones", async () => {
    const tables = await all<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE name IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name",
    );
    expect(tables.map((t) => t.name)).toEqual([
      "dailies",
      "daily_answers",
      "daily_games",
      "daily_results",
      "devices",
      "entities",
      "entity_aliases",
      "entity_classes",
      "entry_reviews",
      "feedback",
      "friends",
      "identities",
      "initials",
      "job_cursors",
      "packs",
      "players",
      "push_subscriptions",
      "puzzles",
      "room_invites",
      "settings",
      "solo_progress",
    ]);
    for (const t of tables) expect(t.sql, t.name).toMatch(/\)\s*STRICT(, WITHOUT ROWID)?$/);
  });

  it("links every player column with a cascading foreign key, but feedback's, which outlives the player", async () => {
    const links = await all<{ t: string; from: string; table: string; on_delete: string }>(
      `SELECT m.name AS t, f."from", f."table", f.on_delete FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'players' ORDER BY 1, 2`,
    );
    expect(links.map((l) => `${l.t}.${l.from} ${l.on_delete}`)).toEqual([
      "daily_games.player_id CASCADE",
      "daily_results.player_id CASCADE",
      "devices.player_id CASCADE",
      "feedback.player_id SET NULL",
      "friends.friend_id CASCADE",
      "friends.player_id CASCADE",
      "identities.player_id CASCADE",
      "push_subscriptions.player_id CASCADE",
      "room_invites.invitee_id CASCADE",
      "room_invites.inviter_id CASCADE",
      "solo_progress.player_id CASCADE",
    ]);
  });

  it("refuses what the checks forbid", async () => {
    const { player } = await makePlayer();
    const other = (await makePlayer()).player;
    await refused("UPDATE players SET account_id = '01890000-0000-7000-8000-00000000abcd' WHERE id = ?", player.id);
    await refused("UPDATE players SET show_on_leaderboard = 2 WHERE id = ?", player.id);
    await refused("UPDATE players SET cur_streak = 'many' WHERE id = ?", player.id); // STRICT: text isn't a number
    await refused("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, ?, 1)", player.id, player.id);
    await refused("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, 999999999, 1)", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at) VALUES ('email', 'x', ?, 1)", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, picture_url) VALUES ('google', 'x', ?, 1, 'http://lh3.googleusercontent.com/a')", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, email) VALUES ('google', 'x', ?, 1, 'no-at-sign')", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, name) VALUES ('google', 'x', ?, 1, '')", player.id);
    await refused("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, status, created_at) VALUES ('x', 'BCDF', ?, ?, 'maybe', 1)", player.id, other.id);
  });

  it("keeps no compaction cursor: old Daily games keep every guess (#182)", async () => {
    expect(await count("job_cursors")).toBe(0);
  });
});
