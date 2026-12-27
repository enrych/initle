// What a per-IP limit counts as one client. An ISP gives one IPv6 customer a whole /64 (2^64 addresses), so a script
// that changes its address inside its own /64 would never reach a budget kept per address: an IPv6 address counts as
// its /64. That is the same sizing as IPv4, where a home's devices share one address.

const GROUP_BITS = 16;
const ADDRESS_GROUPS = 8;
const NETWORK_BITS = 64;
const NETWORK_GROUPS = NETWORK_BITS / GROUP_BITS;
const IPV6_CHARACTERS = /^[0-9a-f:.]+$/i;
/** The groups before an IPv4-mapped address's IPv4 (`::ffff:203.0.113.7`). */
const IPV4_MAPPED_PREFIX = ["0", "0", "0", "0", "0", "ffff"];
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;

/**
 * An IPv6 address's /64 (`2001:db8:0:1::/64`), however the address is written; an IPv4-mapped one's IPv4. An IPv4
 * address, or a value that is no address (wrangler dev's "local"), is itself.
 */
export function resolveClientNetwork(ip: string): string {
  const groups = readIpv6Groups(ip);
  if (!groups) return ip;
  if (isIpv4Mapped(groups)) return readMappedIpv4(groups);
  return `${groups.slice(0, NETWORK_GROUPS).join(":")}::/${NETWORK_BITS}`;
}

/** All eight groups of an IPv6 address, each in lower case without leading zeros; null when `ip` isn't one. */
function readIpv6Groups(ip: string): string[] | null {
  const url = `http://[${ip}]`;
  if (!IPV6_CHARACTERS.test(ip) || !URL.canParse(url)) return null;
  // The URL parser checks the address and writes it one way: lower case, no leading zeros, zero groups left out at "::".
  const [head, tail] = new URL(url).hostname.slice(1, -1).split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const leftOutGroups = Array<string>(ADDRESS_GROUPS - headGroups.length - tailGroups.length).fill("0");
  return [...headGroups, ...leftOutGroups, ...tailGroups];
}

/** Whether the address is an IPv4 address written as IPv6: its /64 is all zeros, shared by every such client. */
function isIpv4Mapped(groups: string[]): boolean {
  return IPV4_MAPPED_PREFIX.every((group, i) => groups[i] === group);
}

/** The IPv4 address in an IPv4-mapped address's last two groups, dotted. */
function readMappedIpv4(groups: string[]): string {
  const bytes = groups.slice(IPV4_MAPPED_PREFIX.length).flatMap((group) => {
    const value = parseInt(group, 16);
    return [value >> BYTE_BITS, value & BYTE_MASK];
  });
  return bytes.join(".");
}
