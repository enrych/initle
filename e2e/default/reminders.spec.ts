// Streak reminders end to end: the Worker's hourly job (its scheduled handler, triggered as wrangler dev offers), the
// reminders queue, and a real encrypted push at the push stand-in, decrypted as the browser would. Only a player with
// notifications on and a streak at risk gets one.
import { dayDate, msToMidnight, reminderText } from "@initle/core";
import { apiClient, okBody, type ApiClient } from "../support/api";
import { expect, test } from "../support/fixtures";
import { AHEAD_ZONE, SEEDED_PLAYERS, type SeededPlayer } from "../support/seeded-players";
import type { PushStub } from "../support/stubs/push";
import { newSubscription, openPush } from "../support/webpush-receiver";
import { TEST_NOW } from "../support/workers";

/** 20:00 in the players' zone the day after they last played: when the hourly job reminds players there (REMIND_HOUR). */
const REMINDER_AT = Date.parse(`${dayDate(AHEAD_ZONE.today + 1)}T20:00:00${AHEAD_ZONE.offset}`);
/** The Worker's local endpoint that runs its scheduled handler at a given time (ms). */
const SCHEDULED_PATH = "/cdn-cgi/local/scheduled";

type Device = { player: SeededPlayer; api: ApiClient };

test("the hourly job reminds a player in the evening whose streak is at risk, with notifications on, and no one else", async ({ baseURL, push }) => {
  const deviceOf = (player: SeededPlayer): Device => ({ player, api: apiClient(baseURL!, { token: player.token }) });
  const [atRisk, notificationsOff, noStreak] = [SEEDED_PLAYERS.reminderAtRisk, SEEDED_PLAYERS.reminderNotificationsOff, SEEDED_PLAYERS.reminderNoStreak].map(deviceOf);
  const subscriptions = await Promise.all([atRisk, notificationsOff, noStreak].map((device) => subscribe(device, push)));
  okBody(await notificationsOff.api.delete("/api/push", { endpoint: subscriptions[1].endpoint }), "Bo turns notifications off");

  const run = await fetch(`${baseURL}${SCHEDULED_PATH}?time=${REMINDER_AT}`);
  expect(run.status, await run.text()).toBe(200);

  const vapidKey = okBody(await apiClient(baseURL!).get("/api/push/key"), "the push key").key;
  const ttl = Math.floor(msToMidnight(AHEAD_ZONE.name, Date.parse(TEST_NOW)) / 1000);
  const reminder = await openPush(await push.nextPush(pathOf(atRisk), 0), subscriptions[0], { pushService: push.url, vapidKey, ttl, urgency: "normal" });
  expect(reminder).toMatchObject({ kind: "streak", url: "/daily", title: reminderText(SEEDED_PLAYERS.reminderAtRisk.streak.days) });
  await push.waitForStrayPushes();
  expect(push.hits(pathOf(atRisk))).toHaveLength(1);
  expect(push.hits(pathOf(notificationsOff))).toHaveLength(0);
  expect(push.hits(pathOf(noStreak))).toHaveLength(0);
});

const pathOf = (device: Device) => `/${device.player.friendCode}`;

async function subscribe(device: Device, push: PushStub) {
  const subscription = await newSubscription(push.url + pathOf(device));
  okBody(await device.api.post("/api/push", { endpoint: subscription.endpoint, keys: subscription.keys }), `${device.player.name} subscribes`);
  return subscription;
}
