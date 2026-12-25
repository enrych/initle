// A small User-Agent reader, for analytics' $os, $browser and $device_type and for feedback's context. Coarse on
// purpose: a handful of buckets, "Other" for the rest. The raw User-Agent is never stored or sent, only these buckets.

export type Os = "iOS" | "Android" | "macOS" | "Windows" | "Linux" | "ChromeOS" | "Other";
export type Browser = "Chrome" | "Safari" | "Firefox" | "Edge" | "Samsung Internet" | "Other";
export type DeviceType = "Mobile" | "Tablet" | "Desktop";
export type Device = { os: Os; browser: Browser; deviceType: DeviceType };

function osOf(ua: string): Os {
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "macOS";
  if (/Linux|X11/.test(ua)) return "Linux";
  return "Other";
}

// Order matters: Edge and Samsung Internet also say "Chrome" and "Safari"; Chrome on iOS says CriOS, Firefox FxiOS.
function browserOf(ua: string): Browser {
  if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
  if (/OPR\/|Opera|YaBrowser\/|UCBrowser\//.test(ua)) return "Other";
  if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua) && /Version\/|Mobile\//.test(ua)) return "Safari";
  // An iOS WebKit view without a browser token is Safari: the installed app (standalone) drops the Safari token.
  if (/iPhone|iPad|iPod/.test(ua) && /AppleWebKit\//.test(ua)) return "Safari";
  return "Other";
}

/**
 * The device behind a User-Agent header. iPadOS reports itself as a Mac by default, so
 * an iPad in desktop mode counts as macOS/Desktop (as PostHog's own parser would).
 */
export function readDevice(ua: string | null | undefined): Device {
  const s = ua ?? "";
  const os = osOf(s);
  const tablet = /iPad|Tablet|PlayBook|Silk\//.test(s) || (os === "Android" && !/Mobile/.test(s));
  const mobile = !tablet && (/Mobi|iPhone|iPod|Windows Phone/.test(s) || os === "Android");
  return { os, browser: browserOf(s), deviceType: tablet ? "Tablet" : mobile ? "Mobile" : "Desktop" };
}
