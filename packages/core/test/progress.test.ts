import { describe, expect, it } from "vitest";
import { b64url, fromB64url, hmacSign, ownerTag, readProgress, readSignedJson, signJson, signProgress, utf8 } from "../src";

const SECRET = "test-secret";
const fresh = { stage: 0, locked: [] };

describe("signed progress", () => {
  it("round-trips for the same puzzle", async () => {
    const t = await signProgress(SECRET, "daily:5", { stage: 3, locked: [0, 2] });
    expect(await readProgress(SECRET, "daily:5", t, 4)).toEqual({ stage: 3, locked: [0, 2] });
  });

  it("starts fresh without a token, a secret, or with junk", async () => {
    const t = await signProgress(SECRET, "daily:5", { stage: 3, locked: [0] });
    expect(await readProgress(SECRET, "daily:5", undefined, 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "daily:5", null, 4)).toEqual(fresh);
    expect(await readProgress(undefined, "daily:5", t, 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "daily:5", "nope", 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "daily:5", `${t}.x`, 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "daily:5", "!!!.???", 4)).toEqual(fresh);
  });

  it("rejects another key, another puzzle, and a tampered payload", async () => {
    const t = await signProgress(SECRET, "daily:5", { stage: 1, locked: [0] });
    expect(await readProgress("other", "daily:5", t, 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "daily:6", t, 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "solo:idioms-1", t, 4)).toEqual(fresh);
    const [, mac] = t.split(".");
    const forged = b64url(new TextEncoder().encode(JSON.stringify({ v: 1, p: "daily:5", s: 4, l: [0, 1, 2, 3] })));
    expect(await readProgress(SECRET, "daily:5", `${forged}.${mac}`, 4)).toEqual(fresh);
    const flipped = fromB64url(mac!);
    flipped[0]! ^= 1;
    expect(await readProgress(SECRET, "daily:5", `${t.split(".")[0]}.${b64url(flipped)}`, 4)).toEqual(fresh);
  });

  it("rejects signed values out of range", async () => {
    expect(await readProgress(SECRET, "p", await signProgress(SECRET, "p", { stage: 9, locked: [] }), 4)).toEqual(fresh);
    expect(await readProgress(SECRET, "p", await signProgress(SECRET, "p", { stage: 1, locked: [7] }), 4)).toEqual(fresh);
  });
});

describe("signed values are scoped to a purpose", () => {
  it("a progress token is signed for progress, and reads as nothing else", async () => {
    const t = await signProgress(SECRET, "daily:5", { stage: 1, locked: [0] });
    expect(await readSignedJson(SECRET, t, "progress")).toEqual({ v: 1, p: "daily:5", s: 1, l: [0] });
    expect(await readSignedJson(SECRET, t, "google-state")).toBeUndefined();
  });

  it("another purpose's value with progress's fields is not progress", async () => {
    const other = await signJson(SECRET, { v: 1, p: "daily:5", s: 3, l: [0, 1] }, "google-state");
    expect(await readProgress(SECRET, "daily:5", other, 4)).toEqual(fresh);
  });

  it("a progress token signed before purposes were required still reads, for one release", async () => {
    const body = utf8(JSON.stringify({ v: 1, p: "daily:5", s: 2, l: [1] }));
    const unscoped = `${b64url(body)}.${b64url(await hmacSign(SECRET, body))}`;
    expect(await readProgress(SECRET, "daily:5", unscoped, 4)).toEqual({ stage: 2, locked: [1] });
  });
});

describe("ownerTag", () => {
  it("is the same for an account, differs between accounts and secrets, and shows nothing of the id", async () => {
    const a = "01890000-0000-7000-8000-00000000000a";
    const tag = await ownerTag(SECRET, a);
    expect(tag).toMatch(/^[\w-]{16}$/);
    expect(await ownerTag(SECRET, a)).toBe(tag);
    expect(await ownerTag(SECRET, "01890000-0000-7000-8000-00000000000b")).not.toBe(tag);
    expect(await ownerTag("other-secret", a)).not.toBe(tag);
  });
});
