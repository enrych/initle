import { b64url } from "@initle/core";
import { describe, expect, it } from "vitest";
import { readGoogleIdToken } from "../src/auth/google-id-token";

const CLIENT_ID = "test-client";
const NOW = Date.UTC(2026, 11, 25);
const PICTURE = "https://lh3.googleusercontent.com/a/ACg8ocK-photo=s96-c";

const VALID = {
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  sub: "1234567890",
  exp: NOW / 1000 + 600,
  email: "ada@example.com",
  email_verified: true,
  name: "Ada Lovelace",
  picture: PICTURE,
};

/** An ID token as Google's token endpoint returns it (the signature part isn't read). */
const encode = (json: object) => b64url(new TextEncoder().encode(JSON.stringify(json)));
const idToken = (claims: object) => `${encode({ alg: "RS256" })}.${encode(claims)}.sig`;
const read = (claims: object) => readGoogleIdToken(idToken(claims), CLIENT_ID, NOW);
const profileOf = (claims: object) => read({ ...VALID, ...claims })?.profile;

describe("readGoogleIdToken", () => {
  it("reads the account id, verified email, name and photo URL", () => {
    expect(read(VALID)).toEqual({ subject: "1234567890", profile: { email: "ada@example.com", name: "Ada Lovelace", pictureUrl: PICTURE } });
  });

  it("refuses a token for another app, from another issuer, expired, without a usable account id, or not a token", () => {
    expect(read({ ...VALID, aud: "someone-else" })).toBeNull();
    expect(read({ ...VALID, iss: "https://evil.example" })).toBeNull();
    expect(read({ ...VALID, exp: NOW / 1000 - 1 })).toBeNull();
    expect(read({ ...VALID, sub: "" })).toBeNull();
    expect(read({ ...VALID, sub: "has space" })).toBeNull();
    expect(readGoogleIdToken("not-a-token", CLIENT_ID, NOW)).toBeNull();
    expect(readGoogleIdToken(42, CLIENT_ID, NOW)).toBeNull();
  });

  it("signs in without the profile parts Google leaves out", () => {
    const { email: _e, email_verified: _v, name: _n, picture: _p, ...bare } = VALID;
    expect(read(bare)).toEqual({ subject: "1234567890", profile: { email: null, name: null, pictureUrl: null } });
  });

  it("keeps an email only when Google has verified it, and only a plausible one", () => {
    expect(profileOf({ email_verified: false })?.email).toBeNull();
    expect(profileOf({ email_verified: "true" })?.email).toBeNull();
    expect(profileOf({ email: "no-at-sign" })?.email).toBeNull();
    expect(profileOf({ email: `${"a".repeat(250)}@x.co` })?.email).toBeNull();
    expect(profileOf({ email: 7 })?.email).toBeNull();
  });

  it("keeps the name trimmed, and none that is blank, too long or holds control characters", () => {
    expect(profileOf({ name: "  Ada  " })?.name).toBe("Ada");
    expect(profileOf({ name: "   " })?.name).toBeNull();
    expect(profileOf({ name: "a".repeat(201) })?.name).toBeNull();
    expect(profileOf({ name: "Ada\nLovelace" })?.name).toBeNull();
  });

  it("keeps the photo URL only over https on Google's photo host, lh3.googleusercontent.com: no other host of that domain", () => {
    expect(profileOf({ picture: PICTURE })?.pictureUrl).toBe(PICTURE);
    expect(profileOf({ picture: "https://googleusercontent.com/x" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "https://sites.googleusercontent.com/a/x" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "https://evil.lh3.googleusercontent.com/a/x" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "http://lh3.googleusercontent.com/a/x" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "https://evil.example/a.png" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "https://evilgoogleusercontent.com/a.png" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "https://lh3.googleusercontent.com.evil.example/a.png" })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: `https://lh3.googleusercontent.com/${"a".repeat(2048)}` })?.pictureUrl).toBeNull();
    expect(profileOf({ picture: "not a url" })?.pictureUrl).toBeNull();
  });
});
