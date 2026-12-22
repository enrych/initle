// Streak reminders end to end: the Worker's hourly job (its scheduled handler, triggered as wrangler dev offers), the
// reminders queue, and a real encrypted push at the push stand-in, decrypted as the browser would. Only a player with
// reminders on and a streak at risk gets one.
import { dayDate, dayNumber, msToMidnight, reminderText, ZONE_HEADER } from "@initle/core";
import { apiClient, AVATAR, createPlayer, learnTodaysAnswer, okBody, type ApiPlayer } from "../support/api";
import { expect, test } from "../support/fixtures";
import type { PushStub } from "../support/stubs/push";
import { newSubscription, openPush } from "../support/webpush-receiver";
import { TEST_NOW } from "../support/workers";

/** UTC+13 all year, and no other spec's players live there: the reminders sent there are this spec's alone. */
const ZONE = "Pacific/Tongatapu";
const ZONE_OFFSET = "+13:00";
/** At TEST_NOW (noon UTC) it is already the next date in Tongatapu. */
const SOLVED_DAY = dayNumber(Date.parse(TEST_NOW)) + 1;
/** 20:00 in Tongatapu the day after the solve: when the hourly job reminds players there (REMIND_HOUR). */
const REMINDER_AT = Date.parse(`${dayDate(SOLVED_DAY + 1)}T20:00:00${ZONE_OFFSET}`);
/** The Worker's local endpoint that runs its scheduled handler at a given time (ms). */
const SCHEDULED_PATH = "/cdn-cgi/local/scheduled";

test("the hourly job reminds a player in the evening whose streak is at risk, with reminders on, and no one else", async ({ baseURL, push }) => {
  const { day, answer } = await learnTodaysAnswer(baseURL!, ZONE);
  expect(day).toBe(SOLVED_DAY);
  const [atRisk, optedOut, noStreak] = await Promise.all(["Ana", "Bo", "Cy"].map((name) => createPlayer(baseURL!, name, { headers: { [ZONE_HEADER]: ZONE } })));
  for (const player of [atRisk, optedOut]) okBody(await player.api.post("/api/daily/guess", { day, guess: answer }), `${player.name} solves`);
  okBody(await optedOut.api.post("/api/me", { name: optedOut.name, avatar: AVATAR, reminders: false }), "Bo turns reminders off");
  okBody(await noStreak.api.get("/api/daily"), "Cy opens the Daily");
  const subscriptions = await Promise.all([atRisk, optedOut, noStreak].map((player) => subscribe(player, push)));
  for (const player of [atRisk, optedOut, noStreak]) await expectZoneStored(baseURL!, player);

  const run = await fetch(`${baseURL}${SCHEDULED_PATH}?time=${REMINDER_AT}`);
  expect(run.status, await run.text()).toBe(200);

  const vapidKey = okBody(await apiClient(baseURL!).get("/api/push/key"), "the push key").key;
  const ttl = Math.floor(msToMidnight(ZONE, Date.parse(TEST_NOW)) / 1000);
  const reminder = await openPush(await push.nextPush(pathOf(atRisk), 0), subscriptions[0], { pushService: push.url, vapidKey, ttl, urgency: "normal" });
  expect(reminder).toMatchObject({ kind: "streak", url: "/daily", title: reminderText(1) });
  await push.waitForStrayPushes();
  expect(push.hits(pathOf(atRisk))).toHaveLength(1);
  expect(push.hits(pathOf(optedOut))).toHaveLength(0);
  expect(push.hits(pathOf(noStreak))).toHaveLength(0);
});

const pathOf = (player: ApiPlayer) => `/${player.id}`;

async function subscribe(player: ApiPlayer, push: PushStub) {
  const subscription = await newSubscription(push.url + pathOf(player));
  okBody(await player.api.post("/api/push", { endpoint: subscription.endpoint, keys: subscription.keys }), `${player.name} subscribes`);
  return subscription;
}

/** The Worker stores a player's zone in the background: once stored, a request naming no zone gets that zone's Daily. */
async function expectZoneStored(baseURL: string, player: ApiPlayer) {
  const withoutZone = apiClient(baseURL, { token: player.token });
  await expect.poll(async () => okBody(await withoutZone.get("/api/daily"), "the Daily").day, { message: `${player.name}'s zone is stored` }).toBe(SOLVED_DAY);
}
