// The test Workers' clock: TEST_NOW pins the instant every calendar date comes from (today's Daily, streaks, boards),
// so a run that crosses midnight stays on one date throughout.
import { dayNumber } from "@initle/core";
import { apiClient, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { TEST_NOW } from "../support/workers";

test("today is the date of TEST_NOW, not of the wall clock", async ({ baseURL }) => {
  expect(okBody(await apiClient(baseURL!).get("/api/health"), "health").day).toBe(dayNumber(Date.parse(TEST_NOW)));
});
