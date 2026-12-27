import { identities } from "@initle/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logFailure, logWarning } from "../src/platform/log";
import { orm } from "./helpers";

const PROFILE = { email: "ada@example.com", name: "Ada Lovelace", picture_url: "https://lh3.googleusercontent.com/a/ada" };
const SUBJECT = "sub-log-1";
const PARAMETERS = [SUBJECT, ...Object.values(PROFILE)];

/** The error of a real statement D1 refuses: a sign-in for a player that doesn't exist. */
async function failQuery(): Promise<unknown> {
  try {
    await orm.insert(identities).values({ provider: "google", subject: SUBJECT, player_id: -1, created_at: 0, ...PROFILE });
  } catch (e) {
    return e;
  }
  throw new Error("The statement was expected to fail");
}

describe("logging a failure", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("prints a failed query as its statement, its stack and its cause, never its parameters", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    logFailure("Saving failed", await failQuery());

    expect(logged).toHaveBeenCalledExactlyOnceWith("Saving failed:", expect.any(String));
    const text = logged.mock.calls[0]![1] as string;
    expect(text).toMatch(/^Failed query: insert into "identities" \(.+\) values \(\?, \?, \?, \?, \?, \?, \?\)\n\s+at /);
    expect(text).toContain("Caused by: Error: D1_ERROR: FOREIGN KEY constraint failed");
    for (const parameter of PARAMETERS) expect(text).not.toContain(parameter);
  });

  it("keeps the parameters out when the failed query is another error's cause", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    logFailure("Saving failed", new Error("The profile was not saved", { cause: await failQuery() }));

    const text = logged.mock.calls[0]![1] as string;
    expect(text).toMatch(/^Error: The profile was not saved\n\s+at /);
    expect(text).toContain('Caused by: Failed query: insert into "identities"');
    for (const parameter of PARAMETERS) expect(text).not.toContain(parameter);
  });

  it("warns with the same text", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

    logWarning("Saving failed", await failQuery());

    expect(warned).toHaveBeenCalledExactlyOnceWith("Saving failed:", expect.stringMatching(/^Failed query: insert into "identities"/));
    for (const parameter of PARAMETERS) expect(warned.mock.calls[0]![1]).not.toContain(parameter);
  });
});
