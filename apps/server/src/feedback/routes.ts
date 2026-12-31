// POST /api/feedback (#141): limited per IP before a player is looked up or made, then per account.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { limitIp } from "../platform/rate-limits";
import { parseBody, readJson } from "../platform/request";
import { json } from "../platform/responses";
import { readDevice } from "../platform/user-agent";
import { type PlayerEnv, limit, player } from "../players/resolve-player";
import { buildFeedback, isFromBot } from "./feedback";
import { emailFeedback } from "./feedback-email";
import { FEEDBACK_INVALID, FeedbackRequest } from "./requests";

export const feedback = new Hono<PlayerEnv>()
  .onError(respondToError)
  .post("/api/feedback", limitIp("feedback-ip"), player, limit("feedback"), async (c) => {
    const request = parseBody(FeedbackRequest, await readJson(c.req.raw), FEEDBACK_INVALID);
    if (isFromBot(request)) return json({ ok: true });
    await emailFeedback(c.env, buildFeedback(request, readDevice(c.req.header("user-agent"))));
    return json({ ok: true });
  });
