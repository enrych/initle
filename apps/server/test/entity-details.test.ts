// An entity's details (#248, #272), opened from a reveal: its label, its class, Wikipedia's short description and its
// other aliases, read only when a player asks.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEntityDetails } from "../src/names/entity-details";
import worker from "../src/index";
import { addEntity, aliasIdOf, countingDb, db } from "./helpers";

let requests = 0;
let augustine: number;
let manual: number;

async function details(entityId: string | number) {
  const ctx = createExecutionContext();
  const headers = { "cf-connecting-ip": `10.193.${++requests >> 8}.${requests & 255}` };
  const res = await worker.fetch(new Request(`https://initle.test/api/entities/${entityId}`, { headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as unknown };
}

const wikidataIdOf = async (id: number) => (await db.prepare("SELECT wikidata_id FROM entities WHERE id = ?").bind(id).first<{ wikidata_id: number }>())!.wikidata_id;

beforeAll(async () => {
  augustine = await addEntity("Augustine of Hippo", 1000, ["Saint Augustine", "Augustine", "St. Augustine"], { description: "Bishop and theologian (354–430)" });
  manual = await addEntity("Quorra Xanthe", null, [], { className: "character" });
});

describe("an entity's details", () => {
  it("are its label, its class, its description and its other aliases as written, each once, in the import's order", async () => {
    expect(await details(augustine)).toEqual({
      status: 200,
      body: {
        label: "Augustine of Hippo",
        entityClass: "person",
        description: "Bishop and theologian (354–430)",
        otherAliases: ["Saint Augustine", "Augustine", "St. Augustine"],
        moreOtherAliases: 0,
        wikidataId: await wikidataIdOf(augustine),
      },
    });
  });

  it("have nothing for what the names data doesn't know, as for an entity added by hand", async () => {
    expect(await details(manual)).toEqual({ status: 200, body: { label: "Quorra Xanthe", entityClass: "character", description: null, otherAliases: [], moreOtherAliases: 0, wikidataId: null } });
  });

  it("list at most 3 other aliases, and how many more it has", async () => {
    const shakespeare = await addEntity("William Shakespeare", 1000, ["Bard of Avon", "Shakespeare", "Shakspeare", "Shakespere", "Shak-spere"]);
    expect(await details(shakespeare)).toMatchObject({ body: { otherAliases: ["Bard of Avon", "Shakespeare", "Shakspeare"], moreOtherAliases: 2 } });
  });

  it("leave out a deleted alias", async () => {
    await db.prepare("UPDATE entity_aliases SET deleted_at = 1 WHERE id = ?").bind(await aliasIdOf(augustine, "Augustine", "A")).run();
    expect(((await details(augustine)).body as { otherAliases: string[] }).otherAliases).toEqual(["Saint Augustine", "St. Augustine"]);
    await db.prepare("UPDATE entity_aliases SET deleted_at = NULL WHERE entity_id = ?").bind(augustine).run();
  });

  it("are a 404 for an entity there is none of, a deleted one, and no entity id at all", async () => {
    const deleted = await addEntity("Quill Xavier", 1000);
    await db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").bind(deleted).run();
    expect(await details(999_999_999)).toEqual({ status: 404, body: { error: "No such entity." } });
    expect(await details(deleted)).toEqual({ status: 404, body: { error: "No such entity." } });
    expect((await details("abc")).status).toBe(404);
    expect((await details(0)).status).toBe(404);
  });

  it("take one D1 trip", async () => {
    const { db: counted, trips } = countingDb(db);
    await loadEntityDetails(counted, augustine);
    expect(trips.n).toBe(1);
  });
});
