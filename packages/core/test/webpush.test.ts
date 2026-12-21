import { describe, expect, it } from "vitest";
import { b64url, encryptPushPayload, fromB64url, vapidHeaders } from "../src";
import { encryptForSubscription } from "../src/push-encryption";

/** Imports a P-256 key pair from base64url `d` + uncompressed public point (JWK needs x/y). */
async function keyPair(d: string, pub: string, usages: KeyUsage[], alg: EcKeyImportParams): Promise<CryptoKeyPair> {
  const p = fromB64url(pub);
  const jwk = { kty: "EC", crv: "P-256", d, x: b64url(p.slice(1, 33)), y: b64url(p.slice(33, 65)) };
  const privateKey = await crypto.subtle.importKey("jwk", jwk, alg, true, usages);
  const publicKey = await crypto.subtle.importKey("raw", p, alg, true, alg.name === "ECDSA" ? ["verify"] : []);
  return { privateKey, publicKey };
}

describe("encryptPushPayload", () => {
  it("matches RFC 8291 Appendix A", async () => {
    // Vectors from RFC 8291 Section 5 / Appendix A, whitespace removed.
    const plaintext = fromB64url("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24");
    const sub = {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    };
    const salt = fromB64url("DGv6ra1nlYgDCS1FRnbzlw");
    const serverKeys = await keyPair(
      "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
      "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
      ["deriveBits"],
      { name: "ECDH", namedCurve: "P-256" },
    );
    const body = await encryptForSubscription(plaintext, sub, salt, serverKeys);
    expect(b64url(body)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
        "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
        "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("uses a fresh salt and sender key each call", async () => {
    const sub = {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    };
    const msg = new TextEncoder().encode("hi");
    const [a, b] = await Promise.all([encryptPushPayload(msg, sub), encryptPushPayload(msg, sub)]);
    expect(a.length).toBe(86 + msg.length + 1 + 16);
    expect(b64url(a)).not.toBe(b64url(b));
  });
});

describe("vapidHeaders", () => {
  it("VAPID JWT verifies with the public key and has aud/exp/sub", async () => {
    const gen = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", gen.privateKey);
    const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", gen.publicKey)));
    const vapid = { publicKey, privateKey: jwk.d!, subject: "mailto:ops@example.com" };
    const now = 1_700_000_000_000;

    const { Authorization } = await vapidHeaders("https://fcm.googleapis.com/fcm/send/abc?x=1", vapid, now);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(Authorization);
    expect(m).not.toBeNull();
    const [, jwt, k] = m!;
    expect(k).toBe(publicKey);

    const [h, p, s] = jwt!.split(".");
    // Pinned: the signed part is byte-for-byte what it was (ECDSA signatures differ every time).
    expect(`${h}.${p}`).toBe(
      "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL2ZjbS5nb29nbGVhcGlzLmNvbSIsImV4cCI6MTcwMDA0MzIwMCwic3ViIjoibWFpbHRvOm9wc0BleGFtcGxlLmNvbSJ9",
    );
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h!)))).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(p!)));
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject });

    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      gen.publicKey,
      fromB64url(s!),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(ok).toBe(true);
  });
});

describe("b64url", () => {
  it("round-trips without padding", () => {
    const bytes = new Uint8Array([0, 251, 255, 1, 2]);
    expect(b64url(bytes)).toBe("APv_AQI");
    expect([...fromB64url("APv_AQI")]).toEqual([...bytes]);
  });
});
