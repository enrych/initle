// The test Workers' clock: TEST_NOW pins the instant every calendar date comes from (today's Daily, streaks, boards),
// so a run that crosses midnight plays one Daily throughout.
import { dayNumber } from "@initle/core";
import { apiClient, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { TEST_NOW } from "../support/workers";

test("today's Daily is the date of TEST_NOW, not of the wall clock", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const today = dayNumber(Date.parse(TEST_NOW));
  expect(okBody(await api.get("/api/health"), "health").day).toBe(today);
  expect(okBody(await api.get("/api/daily"), "today's Daily").day).toBe(today);
});
