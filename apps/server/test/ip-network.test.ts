import { describe, expect, it } from "vitest";
import { resolveClientNetwork } from "../src/platform/ip-network";

describe("the network a per-IP limit counts an address as", () => {
  it("is an IPv6 address's /64, however the address is written", () => {
    const sameNetwork = [
      "2001:db8:12:3400::1",
      "2001:db8:12:3400:ffff:ffff:ffff:ffff",
      "2001:0DB8:0012:3400:0000:0000:0000:0001",
      "2001:db8:12:3400:a:b:c:d",
    ];
    for (const ip of sameNetwork) expect(resolveClientNetwork(ip), ip).toBe("2001:db8:12:3400::/64");
  });

  it("fills in the zero groups an address leaves out, wherever they fall", () => {
    expect(resolveClientNetwork("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(resolveClientNetwork("2001:db8::5:6:7:8:9")).toBe("2001:db8:0:5::/64");
    expect(resolveClientNetwork("2001:db8:0:1::")).toBe("2001:db8:0:1::/64");
    expect(resolveClientNetwork("::1")).toBe("0:0:0:0::/64");
  });

  it("tells one customer's /64 from the next", () => {
    expect(resolveClientNetwork("2001:db8:12:3401::1")).not.toBe(resolveClientNetwork("2001:db8:12:3400::1"));
  });

  it("is an IPv4 address itself", () => {
    expect(resolveClientNetwork("203.0.113.7")).toBe("203.0.113.7");
    expect(resolveClientNetwork("203.0.113.8")).toBe("203.0.113.8");
  });

  it("is an IPv4-mapped IPv6 address's IPv4, however it is written, so mapped clients never share one key", () => {
    for (const mapped of ["::ffff:203.0.113.7", "::FFFF:cb00:7107", "0:0:0:0:0:ffff:203.0.113.7"]) expect(resolveClientNetwork(mapped), mapped).toBe("203.0.113.7");
    expect(resolveClientNetwork("::ffff:203.0.113.8")).toBe("203.0.113.8");
  });

  it("is the value itself when it is no address: wrangler dev's \"local\", or a header nobody valid sent", () => {
    for (const notAnAddress of ["local", "2001:db8::1::2", "2001:db8:12:3400:1:2:3:4:5", "::1]/x[", "g::1"]) expect(resolveClientNetwork(notAnAddress)).toBe(notAnAddress);
  });
});
