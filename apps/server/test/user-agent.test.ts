import { describe, expect, it } from "vitest";
import { readDevice } from "../src/platform/user-agent";

// Real User-Agent strings, one per bucket that matters.
const CASES: [string, string, ReturnType<typeof readDevice>][] = [
  [
    "iPhone Safari",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    { os: "iOS", browser: "Safari", deviceType: "Mobile" },
  ],
  [
    "iPhone Chrome",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    { os: "iOS", browser: "Chrome", deviceType: "Mobile" },
  ],
  [
    "iPhone installed app (standalone: no Safari token)",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    { os: "iOS", browser: "Safari", deviceType: "Mobile" },
  ],
  [
    "iPad Safari (mobile site)",
    "Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
    { os: "iOS", browser: "Safari", deviceType: "Tablet" },
  ],
  [
    "Android Chrome phone",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    { os: "Android", browser: "Chrome", deviceType: "Mobile" },
  ],
  [
    "Android Chrome tablet",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    { os: "Android", browser: "Chrome", deviceType: "Tablet" },
  ],
  [
    "Samsung Internet",
    "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
    { os: "Android", browser: "Samsung Internet", deviceType: "Mobile" },
  ],
  [
    "Android Firefox",
    "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
    { os: "Android", browser: "Firefox", deviceType: "Mobile" },
  ],
  [
    "Mac Chrome",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    { os: "macOS", browser: "Chrome", deviceType: "Desktop" },
  ],
  [
    "Mac Safari (also an iPad in desktop mode)",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    { os: "macOS", browser: "Safari", deviceType: "Desktop" },
  ],
  [
    "Windows Edge",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    { os: "Windows", browser: "Edge", deviceType: "Desktop" },
  ],
  [
    "Windows Firefox",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    { os: "Windows", browser: "Firefox", deviceType: "Desktop" },
  ],
  [
    "Linux Chrome",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    { os: "Linux", browser: "Chrome", deviceType: "Desktop" },
  ],
  [
    "ChromeOS",
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    { os: "ChromeOS", browser: "Chrome", deviceType: "Desktop" },
  ],
  [
    "Opera (another browser)",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
    { os: "Windows", browser: "Other", deviceType: "Desktop" },
  ],
  ["a script", "curl/8.7.1", { os: "Other", browser: "Other", deviceType: "Desktop" }],
];

describe("readDevice", () => {
  it.each(CASES)("%s", (_name, ua, want) => expect(readDevice(ua)).toEqual(want));

  it("reads a missing or empty header as Other/Desktop", () => {
    for (const ua of [null, undefined, ""]) expect(readDevice(ua)).toEqual({ os: "Other", browser: "Other", deviceType: "Desktop" });
  });
});
