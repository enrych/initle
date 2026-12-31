// The names data, as players read it: an entity's details, from a reveal, and the letters a game's initials may be
// picked from. No player is needed; the limits count per IP.
import type { OfferedLetters } from "@initle/core";
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { error, json } from "../platform/responses";
import { loadEntityDetails } from "./entity-details";
import { findOfferedLetters } from "./offered-letters";

export const names = new Hono<{ Bindings: Env }>()
  .onError(respondToError)
  .get("/api/entities/:entityId{[1-9][0-9]{0,14}}", limitIp("entity-lookup"), async (c) => {
    const details = await loadEntityDetails(c.env.DB, Number(c.req.param("entityId")));
    return details ? json(details) : error(404, "No such entity.");
  })
  .get("/api/initials/letters", limitIp("letters-lookup"), async (c) => json({ offered: await findOfferedLetters(c.env.DB) } satisfies OfferedLetters));
