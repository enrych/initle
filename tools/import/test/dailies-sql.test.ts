import type { DatabaseSync } from "node:sqlite";
import { dayDate, dayNumber } from "@initle/core";
import { describe, expect, it } from "vitest";
import { parseDailyChoice, requireSettable, setDailySql } from "../src/dailies/dailies-sql";
import { migrated } from "./migrated-db";

const NOW = Date.parse("2027-03-10T12:00:00Z");
/** The first date no player is on at NOW: UTC's today and tomorrow are someone's today. */
const FIRST_SETTABLE = dayDate(dayNumber(NOW) + 2);

describe("the owner's Daily for a date", () => {
  it("makes the initials that date's Daily, and replaces the Daily the date had", () => {
    const db = migrated();
    const [srk, sm] = [addInitials(db, "SRK"), addInitials(db, "SM")];
    db.exec(setDailySql({ date: FIRST_SETTABLE, initials: "SRK" }));
    expect(dailiesOf(db)).toEqual([{ daily_date: FIRST_SETTABLE, initials_id: srk }]);
    db.exec(setDailySql({ date: FIRST_SETTABLE, initials: "SM" }));
    expect(dailiesOf(db)).toEqual([{ daily_date: FIRST_SETTABLE, initials_id: sm }]);
  });

  it("may make initials the Daily of several dates", () => {
    const db = migrated();
    const srk = addInitials(db, "SRK");
    db.exec(`INSERT INTO dailies (daily_date, initials_id) VALUES ('2027-01-01', ${srk})`);
    db.exec(setDailySql({ date: FIRST_SETTABLE, initials: "SRK" }));
    expect(dailiesOf(db)).toEqual([
      { daily_date: "2027-01-01", initials_id: srk },
      { daily_date: FIRST_SETTABLE, initials_id: srk },
    ]);
  });

  it("writes nothing for initials no alias has, or a date played since it was read", () => {
    const db = migrated();
    const srk = addInitials(db, "SRK");
    db.exec(setDailySql({ date: FIRST_SETTABLE, initials: "XYZ" }));
    expect(dailiesOf(db)).toEqual([]);
    db.exec(`INSERT INTO dailies (daily_date, initials_id) VALUES ('${FIRST_SETTABLE}', ${srk})`);
    db.exec("INSERT INTO players (id, account_id, friend_code, name, avatar, created_at, last_seen_at) VALUES (1, '01890000-0000-7000-8000-000000000001', 'QBCDFG', 'P', '', 0, 0)");
    db.exec(`INSERT INTO daily_games (player_id, daily_date, started_at) VALUES (1, '${FIRST_SETTABLE}', 0)`);
    db.exec(setDailySql({ date: FIRST_SETTABLE, initials: "SM" }));
    expect(dailiesOf(db)).toEqual([{ daily_date: FIRST_SETTABLE, initials_id: srk }]);
  });

  it("refuses initials no alias has, and a date with games", () => {
    const choice = { date: FIRST_SETTABLE, initials: "SRK" };
    expect(() => requireSettable(choice, { initialsId: null, games: 0 })).toThrow(/No initials SRK/);
    expect(() => requireSettable(choice, { initialsId: 1, games: 3 })).toThrow(/has 3 games/);
    expect(() => requireSettable(choice, { initialsId: 1, games: 0 })).not.toThrow();
  });

  it("takes a date no player is on yet and initials in any case, and refuses anything else", () => {
    expect(parseDailyChoice(` ${FIRST_SETTABLE} `, " srk ", NOW)).toEqual({ date: FIRST_SETTABLE, initials: "SRK" });
    expect(() => parseDailyChoice(dayDate(dayNumber(NOW) + 1), "SRK", NOW)).toThrow(/players are on or past/);
    expect(() => parseDailyChoice("2020-01-01", "SRK", NOW)).toThrow(/players are on or past/);
    for (const bad of ["2027-02-30", "10 March", "2027-3-20"]) expect(() => parseDailyChoice(bad, "SRK", NOW), bad).toThrow(/YYYY-MM-DD/);
    for (const bad of ["S R K", "S.R.K", ""]) expect(() => parseDailyChoice(FIRST_SETTABLE, bad, NOW), bad).toThrow(/letters only/);
  });
});

function addInitials(db: DatabaseSync, initials: string): number {
  return (db.prepare("INSERT INTO initials (initials) VALUES (?) RETURNING id").get(initials) as { id: number }).id;
}

const dailiesOf = (db: DatabaseSync) => db.prepare("SELECT daily_date, initials_id FROM dailies ORDER BY daily_date").all().map((row) => ({ ...row }));
