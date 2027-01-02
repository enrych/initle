// The names data, as players read it: an entity's details, from a reveal, and a round's stuck hint, once the player is
// stuck. No player is needed; the limits count per IP.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { error, json } from "../platform/responses";
import { database } from "@initle/db/d1";
import { loadEntityDetails } from "./entity-details";
import { MAX_DRAWN_LETTERS } from "./initials-draw";
import { loadStuckHint } from "./stuck-hint";

export const names = new Hono<{ Bindings: Env }>()
  .onError(respondToError)
  .get("/api/entities/:entityId{[1-9][0-9]{0,14}}", limitIp("entity-lookup"), async (c) => {
    const details = await loadEntityDetails(c.env.DB, Number(c.req.param("entityId")));
    return details ? json(details) : error(404, "No such entity.");
  })
  .get(`/api/stuck-hints/:initials{[A-Z]{1,${MAX_DRAWN_LETTERS}}}`, limitIp("stuck-hint"), async (c) => json(await loadStuckHint(database(c.env.DB), c.req.param("initials"))));
