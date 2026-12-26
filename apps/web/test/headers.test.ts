// The site's response headers (public/_headers) are a static file, so what they share with the code is checked here.
import { AVATAR_PHOTO_HOST } from "@initle/core/client";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

/** The sources the Content-Security-Policy gives `directive`. */
function sourcesOf(directive: string): string[] {
  const policy = headers.match(/^\s*Content-Security-Policy: (.+)$/m)![1]!;
  const [, ...sources] = policy.split(";").map((part) => part.trim().split(/\s+/)).find(([name]) => name === directive)!;
  return sources;
}

describe("the Content-Security-Policy", () => {
  it("lets images load from the app itself and the avatar photo host (with its subdomains), and from nowhere else", () => {
    expect(sourcesOf("img-src")).toEqual(["'self'", "data:", "blob:", `https://${AVATAR_PHOTO_HOST}`, `https://*.${AVATAR_PHOTO_HOST}`]);
  });
});
