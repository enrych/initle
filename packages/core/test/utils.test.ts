// The shared helpers: bytes, crypto, random, json, collections, time. Vectors marked "pinned" were computed
// with the copies these replaced, so tokens, hashes and ids in flight keep their exact format.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  SECOND_MS,
  b64url,
  chunk,
  concat,
  fromB64url,
  fromUtf8,
  hmacSign,
  hmacVerify,
  parseJson,
  pick,
  pickDifferent,
  randomBytes,
  randomHex,
  randomString,
  readSignedJson,
  setBounded,
  sha256Hex,
  signJson,
  timingSafeEqual,
  toHex,
  utf8,
  uuidv7,
} from "../src";

/** getRandomValues filled with a fixed pattern, so random helpers have known outputs. */
function fixedRandom() {
  vi.spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
    const bytes = new Uint8Array(a!.buffer, a!.byteOffset, a!.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 11) & 255;
    return a;
  });
}

afterEach(() => vi.restoreAllMocks());

describe("bytes", () => {
  it("utf8 round-trips, including non-ASCII", () => {
    expect([...utf8("é€")]).toEqual([0xc3, 0xa9, 0xe2, 0x82, 0xac]);
    expect(fromUtf8(utf8("Initle · 🔥"))).toBe("Initle · 🔥");
  });

  it("toHex is lowercase, two digits a byte", () => {
    expect(toHex(new Uint8Array([0, 1, 15, 16, 171, 255]))).toBe("00010f10abff");
    expect(toHex(new Uint8Array())).toBe("");
  });

  it("b64url is RFC 4648 §5 without padding (pinned), and fromB64url reverses it", () => {
    expect(b64url(new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]))).toBe("AAEC-vv8_f7_");
    expect(b64url(utf8("hi?>"))).toBe("aGk_Pg");
    for (const n of [0, 1, 2, 3, 4, 31, 32, 65]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + 3) & 255);
      expect(fromB64url(b64url(bytes))).toEqual(bytes);
    }
    expect(fromB64url("aGk_Pg==")).toEqual(utf8("hi?>"));
    expect(() => fromB64url("!!!")).toThrow();
  });

  it("concat joins in order", () => {
    expect([...concat(new Uint8Array([1, 2]), new Uint8Array(), new Uint8Array([3]))]).toEqual([1, 2, 3]);
  });
});

describe("crypto", () => {
  it("sha256Hex matches FIPS 180-2 (pinned: device token hashes)", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("hmacSign matches RFC 4231 test case 2, and hmacVerify checks it", async () => {
    const mac = await hmacSign("Jefe", utf8("what do ya want for nothing?"));
    expect(toHex(mac)).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    expect(await hmacVerify("Jefe", mac, utf8("what do ya want for nothing?"))).toBe(true);
    expect(await hmacVerify("Jefe", mac, utf8("what do ya want for nothing!"))).toBe(false);
    expect(await hmacVerify("jefe", mac, utf8("what do ya want for nothing?"))).toBe(false);
  });

  it("a signed value keeps its exact format (pinned: the Google state cookie)", async () => {
    expect(await signJson("test-secret", { g: 1, h: "ab", n: "cd", o: "http://localhost", e: 1 }, "google-state")).toBe(
      "eyJnIjoxLCJoIjoiYWIiLCJuIjoiY2QiLCJvIjoiaHR0cDovL2xvY2FsaG9zdCIsImUiOjF9.G6q8d-OCSanzSbPzP-Dt-e8QGw9pKpkBNRRksaGArbM",
    );
  });

  it("a signed value is read back only with its secret and purpose, and never once edited", async () => {
    const signed = await signJson("test-secret", { n: 1 }, "google-state");
    expect(await readSignedJson("test-secret", signed, "google-state")).toEqual({ n: 1 });
    expect(await readSignedJson("other-secret", signed, "google-state")).toBeUndefined();
    expect(await readSignedJson("test-secret", signed, "google-pending")).toBeUndefined();
    expect(await readSignedJson(undefined, signed, "google-state")).toBeUndefined();
    const [body, mac] = signed.split(".");
    expect(await readSignedJson("test-secret", `${b64url(utf8('{"n":2}'))}.${mac}`, "google-state")).toBeUndefined();
    for (const malformed of [body, `${signed}.x`, "", 5, null]) expect(await readSignedJson("test-secret", malformed, "google-state")).toBeUndefined();
  });

  it("timingSafeEqual is plain equality", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "ab")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});

describe("random", () => {
  it("crypto helpers: lengths and alphabets", () => {
    expect(randomBytes(10)).toHaveLength(10);
    expect(randomHex(16)).toMatch(/^[0-9a-f]{32}$/);
    expect(randomHex(10)).toMatch(/^[0-9a-f]{20}$/);
    expect(randomString("ABC", 50)).toMatch(/^[ABC]{50}$/);
  });

  it("the same bytes give the same ids as the copies they replaced (pinned: tokens, invite ids, codes, UUIDv7)", () => {
    fixedRandom();
    // The old inline form: [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").
    expect(randomHex(10)).toBe("0b30557a9fc4e90e3358");
    // The old inline form: [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("").
    expect(randomString("BCDFGHJKLMNPQRSTVWXZ", 4)).toBe("PLHD");
    expect(uuidv7(1_700_000_000_000)).toBe("018bcfe5-6800-790e-b358-7da2c7ec1136");
  });

  it("pick draws from the source it's given", () => {
    expect(pick(["a", "b", "c"], () => 0)).toBe("a");
    expect(pick(["a", "b", "c"], () => 0.5)).toBe("b");
    expect(pick(["a", "b", "c"], () => 0.999)).toBe("c");
  });

  it("pickDifferent draws different elements from the source it's given, at most the whole list, leaving the list as it was", () => {
    const list = ["a", "b", "c", "d"];
    expect(pickDifferent(list, 2, () => 0)).toEqual(["a", "d"]);
    expect(pickDifferent(list, 3, () => 0.999)).toEqual(["d", "c", "b"]);
    expect(pickDifferent(list, 9, () => 0.5).sort()).toEqual(list);
    expect(pickDifferent(list, 0, () => 0)).toEqual([]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });
});

describe("json", () => {
  it("parseJson: the value, or undefined for anything that isn't JSON", () => {
    expect(parseJson('{"a":[1,"x"]}')).toEqual({ a: [1, "x"] });
    expect(parseJson("null")).toBe(null);
    expect(parseJson("0")).toBe(0);
    expect(parseJson("")).toBeUndefined();
    expect(parseJson("{nope")).toBeUndefined();
  });
});

describe("collections", () => {
  it("chunk splits into slices of the size, the last one shorter, and refuses a size under 1", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([1, 2], 5)).toEqual([[1, 2]]);
    expect(chunk([], 3)).toEqual([]);
    expect(() => chunk([1], 0)).toThrow(RangeError);
  });

  it("setBounded keeps the newest `max`, re-setting a key makes it newest", () => {
    const m = new Map<string, number>();
    for (const k of ["a", "b", "c"]) setBounded(m, k, 1, 3);
    setBounded(m, "a", 2, 3);
    setBounded(m, "d", 1, 3);
    expect([...m.keys()]).toEqual(["c", "a", "d"]);
    expect(m.get("a")).toBe(2);
  });
});

describe("time", () => {
  it("durations are in milliseconds", () => {
    expect([SECOND_MS, MINUTE_MS, HOUR_MS, DAY_MS]).toEqual([1_000, 60_000, 3_600_000, 86_400_000]);
  });
});
