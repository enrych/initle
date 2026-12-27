import { afterEach, describe, expect, it, vi } from "vitest";
import { logFailure, logWarning } from "../src/platform/log";
import { FAILED_QUERY_PARAMETERS as PARAMETERS, failQuery } from "./helpers";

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
