// POST /api/reminder-card: the page says what became of the card asking to turn reminders on; only analytics hears it.
import { ReminderCardEvent } from "@initle/core";
import { Hono } from "hono";
import { type Who, track, whoOf } from "../analytics/analytics";
import { respondToError } from "../platform/errors";
import { parseBody, readJson } from "../platform/request";
import { ctxOf, json } from "../platform/responses";
import { type PlayerEnv, limit, player } from "../players/resolve-player";
import { REMINDER_CARD_INVALID, ReminderCardRequest } from "./requests";

export const reminderCard = new Hono<PlayerEnv>()
  .onError(respondToError)
  .post("/api/reminder-card", player, limit("reminder-card"), async (c) => {
    const { event } = parseBody(ReminderCardRequest, await readJson(c.req.raw), REMINDER_CARD_INVALID);
    ctxOf(c).waitUntil(trackReminderCard(c.env, whoOf(c.req.raw, c.var.player!), event));
    return json({ ok: true });
  });

function trackReminderCard(env: Env, who: Who, event: ReminderCardEvent): Promise<void> {
  if (event === ReminderCardEvent.SHOWN) return track(env, who, "reminder_card_shown", {});
  return track(env, who, "reminder_card_answered", { answer: event });
}
