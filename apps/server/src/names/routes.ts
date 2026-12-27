// The names index, as players read it: a name's details, from a reveal. No player is needed; the limit counts per IP.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { error, json } from "../platform/responses";
import { loadNameDetails } from "./name-details";

export const names = new Hono<{ Bindings: Env }>()
  .onError(respondToError)
  .get("/api/names/:nameId{[1-9][0-9]{0,14}}", limitIp("name-lookup"), async (c) => {
    const details = await loadNameDetails(c.env.DB, Number(c.req.param("nameId")));
    return details ? json(details) : error(404, "No such name.");
  });
