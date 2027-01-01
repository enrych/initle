// The names data, as players read it: an entity's details, from a reveal. No player is needed; the limit counts per IP.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { error, json } from "../platform/responses";
import { loadEntityDetails } from "./entity-details";

export const names = new Hono<{ Bindings: Env }>()
  .onError(respondToError)
  .get("/api/entities/:entityId{[1-9][0-9]{0,14}}", limitIp("entity-lookup"), async (c) => {
    const details = await loadEntityDetails(c.env.DB, Number(c.req.param("entityId")));
    return details ? json(details) : error(404, "No such entity.");
  });
