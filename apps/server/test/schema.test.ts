// The schema after #94 (migrations/0011), #95 (0013, games dropped), #103 (0014: solo_progress; 0015: content_version
// dropped), #104 (0018: puzzles.source), #107 (0019: job_cursors) and #165 (0023: puzzles.imdb_id).
import { describe, expect, it } from "vitest";
import { count, dailyItem, db, makePlayer } from "./helpers";

const all = async <T>(sql: string) => (await db.prepare(sql).all<T>()).results;
const refused = async (sql: string, ...binds: unknown[]) => expect(db.prepare(sql).bind(...binds).run()).rejects.toThrow();

describe("schema (#94)", () => {
  it("has the target tables, every one STRICT, and none of the dropped ones", async () => {
    const tables = await all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name");
    expect(tables.map((t) => t.name)).toEqual([
      "daily_guesses",
      "daily_results",
      "devices",
      "friends",
      "identities",
      "job_cursors",
      "packs",
      "players",
      "push_subscriptions",
      "puzzles",
      "room_invites",
      "solo_progress",
    ]);
    for (const t of tables) expect(t.sql, t.name).toMatch(/\)\s*STRICT$/);
  });

  it("links every player column with a cascading foreign key", async () => {
    const links = await all<{ t: string; from: string; table: string; on_delete: string }>(
      `SELECT m.name AS t, f."from", f."table", f.on_delete FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'players' ORDER BY 1, 2`,
    );
    expect(links.map((l) => `${l.t}.${l.from} ${l.on_delete}`)).toEqual([
      "daily_results.player_id CASCADE",
      "devices.player_id CASCADE",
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
    const item = await dailyItem(30);
    await refused("UPDATE players SET account_id = '01890000-0000-7000-8000-00000000abcd' WHERE id = ?", player.id);
    await refused("UPDATE players SET show_on_leaderboard = 2 WHERE id = ?", player.id);
    await refused("UPDATE players SET cur_streak = 'many' WHERE id = ?", player.id); // STRICT: text isn't a number
    await refused("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, ?, 1)", player.id, player.id);
    await refused("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, 999999999, 1)", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at) VALUES ('email', 'x', ?, 1)", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, picture_url) VALUES ('google', 'x', ?, 1, 'http://lh3.googleusercontent.com/a')", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, email) VALUES ('google', 'x', ?, 1, 'no-at-sign')", player.id);
    await refused("INSERT INTO identities (provider, subject, player_id, created_at, name) VALUES ('google', 'x', ?, 1, '')", player.id);
    await refused("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at, solved_at, failed_at) VALUES (?, ?, '[]', 1, 2, 2)", player.id, item.id);
    await refused("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at) VALUES (?, ?, '[1,2,3,4,5,6]', 1)", player.id, item.id);
    await refused("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at) VALUES (?, 'nope-1', '[]', 1)", player.id);
    await refused("INSERT INTO daily_results (player_id, puzzle_id, daily_date, started_at, guesses) VALUES (?, ?, '2030-01-01', 1, 6)", player.id, item.id);
    await db.prepare("INSERT INTO daily_results (player_id, puzzle_id, daily_date, started_at) VALUES (?, ?, '2030-01-01', 1)").bind(player.id, item.id).run();
    const guess = "INSERT INTO daily_guesses (player_id, daily_date, guess_number, guess, words_found) VALUES (?, '2030-01-01', ?, ?, ?)";
    for (const [n, text, words] of [[0, "x", 0], [6, "x", 0], [1, "", 0], [1, "x".repeat(121), 0], [1, "x", -1]] as const) await refused(guess, player.id, n, text, words);
    await db.prepare("DELETE FROM daily_results WHERE player_id = ?").bind(player.id).run();
    await refused("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, status, created_at) VALUES ('x', 'BCDF', ?, ?, 'maybe', 1)", player.id, other.id);
    expect(await count("daily_results", "player_id = ?", player.id)).toBe(0);
  });

  it("keeps one puzzle per import source, in the 'wikidata:Q<n>' form (#104)", async () => {
    const add = (n: number, source: string | null) =>
      db.prepare("INSERT INTO puzzles (id, pack_id, answer, hint, source) VALUES (?, 'movies', ?, 'a hint', ?)").bind(`movies-${900000 + n}`, `Answer Number ${n}`, source).run();
    await add(1, "wikidata:Q42");
    await add(2, null);
    await add(3, null);
    await expect(add(4, "wikidata:Q42")).rejects.toThrow();
    for (const bad of ["wikidata:Q", "wikidata:Q0", "wikidata:Q12a", "Q42", "imdb:tt0111161"]) await expect(add(5, bad), bad).rejects.toThrow();
    expect(await count("puzzles", "source = 'wikidata:Q42'")).toBe(1);
  });

  it("keeps one puzzle per IMDb id, in the 'tt<n>' form, beside or without a source (#165)", async () => {
    const add = (n: number, source: string | null, imdbId: string | null) =>
      db
        .prepare("INSERT INTO puzzles (id, pack_id, answer, hint, source, imdb_id) VALUES (?, 'movies', ?, 'a hint', ?, ?)")
        .bind(`movies-${910000 + n}`, `Answer Number ${n}`, source, imdbId)
        .run();
    await add(1, null, "tt0111161");
    await add(2, "wikidata:Q910002", "tt0068646");
    await add(3, null, null);
    await add(4, null, null);
    await expect(add(5, null, "tt0111161")).rejects.toThrow();
    for (const bad of ["tt", "tt12a", "nm0000001", "0111161", "TT0111161"]) await expect(add(6, null, bad), bad).rejects.toThrow();
    expect(await count("puzzles", "imdb_id = 'tt0111161'")).toBe(1);
  });
  it("keeps no compaction cursor: old Daily games keep every guess (#182)", async () => {
    expect(await count("job_cursors")).toBe(0);
  });
});
