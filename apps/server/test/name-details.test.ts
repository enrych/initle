// A name's details (#248), opened from a reveal: its own name, Wikipedia's short description and its other names,
// read only when a player asks.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index";
import { addName, countingDb, db } from "./helpers";
import { loadNameDetails } from "../src/names/name-details";

const FIRST_WIKIDATA_ID = 4_100_000_000;
let requests = 0;
let augustine: number;
let plain: number;

async function details(nameId: string | number) {
  const ctx = createExecutionContext();
  const headers = { "cf-connecting-ip": `10.193.${++requests >> 8}.${requests & 255}` };
  const res = await worker.fetch(new Request(`https://initle.test/api/names/${nameId}`, { headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as unknown };
}

beforeAll(async () => {
  augustine = await addName(FIRST_WIKIDATA_ID, "Augustine of Hippo", 1000, ["Saint Augustine", "Augustine", "St. Augustine"], {
    kind: "person",
    year: 354,
    country: "DZ",
    description: "Bishop and theologian (354–430)",
  });
  plain = await addName(FIRST_WIKIDATA_ID + 1, "Quorra Xanthe", 1000);
});

describe("a name's details", () => {
  it("are its own name, what it is, and its other names as written, in the import's order", async () => {
    expect(await details(augustine)).toEqual({
      status: 200,
      body: {
        name: "Augustine of Hippo",
        kind: "person",
        year: 354,
        country: "DZ",
        description: "Bishop and theologian (354–430)",
        otherNames: ["Saint Augustine", "Augustine", "St. Augustine"],
        wikidataId: FIRST_WIKIDATA_ID,
      },
    });
  });

  it("have nothing for what the index doesn't know", async () => {
    expect(await details(plain)).toEqual({
      status: 200,
      body: { name: "Quorra Xanthe", kind: null, year: null, country: null, description: null, otherNames: [], wikidataId: FIRST_WIKIDATA_ID + 1 },
    });
  });

  it("leave out an other name the owner denied", async () => {
    await db.prepare("INSERT INTO name_rulings (initials, match_key, ruling) VALUES ('A', 'augustine', 'deny')").run();
    expect(((await details(augustine)).body as { otherNames: string[] }).otherNames).toEqual(["Saint Augustine", "St. Augustine"]);
    await db.prepare("DELETE FROM name_rulings").run();
  });

  it("are a 404 for a name the index doesn't have, and for no name id at all", async () => {
    expect(await details(999_999_999)).toEqual({ status: 404, body: { error: "No such name." } });
    expect((await details("abc")).status).toBe(404);
    expect((await details(0)).status).toBe(404);
  });

  it("take one D1 trip", async () => {
    const { db: counted, trips } = countingDb(db);
    await loadNameDetails(counted, augustine);
    expect(trips.n).toBe(1);
  });
});
