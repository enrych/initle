// Players' games of the Daily and the entities named in them (daily_games, daily_answers).
import { dayDate } from "@initle/core";
import { QueryBuilder, and, dailies, dailyAnswers, dailyGames, entityAliases, entityClasses, eq, initials, liveEntities, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { ENTITY_CLASS_COLUMN } from "../names/entity-queries";

/** A player's game of one Daily, by the Daily's number. */
export type GameKey = { playerId: number; day: number };

/** An entity named in a game: the alias the entry matched, and the text as typed. */
export type AnswerToSave = { entityId: number; aliasId: number; entry: string };

const isGame = (t: typeof dailyGames | typeof dailyAnswers, { playerId, day }: GameKey) => and(eq(t.player_id, playerId), eq(t.daily_date, dayDate(day)));

export const DAILY_GAMES = {
  /** When the player started the key's game: a list of 0 rows (not started) or 1. */
  startedAt: (orm: Database, key: GameKey) => orm.select({ started_at: dailyGames.started_at }).from(dailyGames).where(isGame(dailyGames, key)),
  /**
   * Starts the game at `at`, unless it was started before (one attempt, and a start again never restarts the clock),
   * and only while `zone` is the player's stored one: the zone that decided the key's date.
   */
  start: (orm: Database, key: GameKey, zone: string, at: number) =>
    orm
      .insert(dailyGames)
      .select(
        new QueryBuilder()
          .select({ player_id: players.id, daily_date: sql`${dayDate(key.day)}`.as("daily_date"), started_at: sql`${at}`.as("started_at") })
          .from(players)
          .where(and(eq(players.id, key.playerId), sql`${players.time_zone} IS ${zone}`)),
      )
      .onConflictDoNothing(),
  /**
   * Credits the game with an entity named at `at`. A list of the one row added, empty when the game already has the
   * entity. The time isn't checked here: started_at never changes, so the caller's check of `at` against the clock
   * can't go stale.
   */
  addAnswer: (orm: Database, key: GameKey, answer: AnswerToSave, at: number) =>
    orm
      .insert(dailyAnswers)
      .values({ player_id: key.playerId, daily_date: dayDate(key.day), entity_id: answer.entityId, alias_id: answer.aliasId, entry: answer.entry, created_at: at })
      .onConflictDoNothing()
      .returning({ entity_id: dailyAnswers.entity_id }),
  /**
   * The live entities the game named, oldest first, each with its class, its alias that matched and the text it was
   * named by: one deleted since is out of the game entirely.
   */
  answers: (orm: Database, key: GameKey) =>
    orm
      .select({
        entityId: dailyAnswers.entity_id,
        label: liveEntities.label,
        alias: entityAliases.alias,
        entityClass: ENTITY_CLASS_COLUMN,
        entry: dailyAnswers.entry,
      })
      .from(dailyAnswers)
      .innerJoin(liveEntities, eq(liveEntities.id, dailyAnswers.entity_id))
      .innerJoin(entityAliases, eq(entityAliases.id, dailyAnswers.alias_id))
      .innerJoin(entityClasses, eq(entityClasses.id, liveEntities.class_id))
      .where(isGame(dailyAnswers, key))
      .orderBy(dailyAnswers.created_at, dailyAnswers.entity_id),
  /** The Daily's initials of the key's day with when the player started it: a list of 0 rows (no Daily yet) or 1. */
  withDaily: (orm: Database, key: GameKey) =>
    orm
      .select({ initials: initials.initials, started_at: dailyGames.started_at })
      .from(dailies)
      .innerJoin(initials, eq(initials.id, dailies.initials_id))
      .leftJoin(dailyGames, and(eq(dailyGames.daily_date, dailies.daily_date), eq(dailyGames.player_id, key.playerId)))
      .where(eq(dailies.daily_date, dayDate(key.day))),
};
