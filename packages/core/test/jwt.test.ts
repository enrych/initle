import { describe, expect, it } from "vitest";
import { b64url, readJwt, signJwt, utf8 } from "../src";

// jwt.io's HS256 example: any JWT library reads what signJwt writes.
const SECRET = "your-256-bit-secret";
const CLAIMS = { sub: "1234567890", name: "John Doe", iat: 1516239022 };
const SIGNED = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

describe("signJwt and readJwt", () => {
  it("sign a standard HS256 JWT", async () => {
    expect(await signJwt(SECRET, CLAIMS)).toBe(SIGNED);
  });

  it("read the claims back only with the secret that signed them", async () => {
    expect(await readJwt(SECRET, SIGNED)).toEqual(CLAIMS);
    expect(await readJwt("another-secret", SIGNED)).toBeUndefined();
  });

  it("refuse edited claims, another algorithm and anything that isn't a JWT", async () => {
    const [header, , mac] = SIGNED.split(".");
    const edited = `${header}.${b64url(utf8(JSON.stringify({ ...CLAIMS, sub: "1" })))}.${mac}`;
    const unsigned = `${b64url(utf8(JSON.stringify({ alg: "none", typ: "JWT" })))}.${SIGNED.split(".")[1]}.`;
    for (const token of [edited, unsigned, `${SIGNED}.x`, SIGNED.slice(0, -2), "a".repeat(32), "", "..", "a.b.c"]) {
      expect(await readJwt(SECRET, token)).toBeUndefined();
    }
  });
});
