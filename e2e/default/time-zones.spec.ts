// The Daily outside UTC: a browser plays the Daily of its own local date, the Workers' clock pinned at TEST_NOW (noon
// UTC). Auckland (UTC+13 in December) is already on the next date then; Los Angeles (UTC-8) is on the same one.
import { dayNumber } from "@initle/core";
import { learnTodaysAnswer } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { TEST_NOW } from "../support/workers";

const UTC_DAY = dayNumber(Date.parse(TEST_NOW));
const ZONES = [
  { zone: "Pacific/Auckland", day: UTC_DAY + 1 },
  { zone: "America/Los_Angeles", day: UTC_DAY },
];

for (const { zone, day } of ZONES) {
  test(`a browser in ${zone} plays the Daily of its own date`, async ({ baseURL, newContext }) => {
    const answer = await learnTodaysAnswer(baseURL!, zone);
    expect(answer.day).toBe(day);
    const context = await newContext({ ...PHONE, timezoneId: zone });
    await context.clock.setFixedTime(TEST_NOW);
    const page = await context.newPage();

    const opened = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/daily");
    await page.goto(`${baseURL}/daily`);
    expect((await (await opened).json()).day).toBe(day);
    const guessed = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/daily/guess");
    await page.getByPlaceholder("Your guess").fill(answer.answer);
    await page.getByPlaceholder("Your guess").press("Enter");
    expect((await guessed).postDataJSON().day).toBe(day);
    await expect(page.getByText("Solved in 1!")).toBeVisible();
  });
}
