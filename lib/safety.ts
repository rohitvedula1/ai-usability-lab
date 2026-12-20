// Safety gate, enforced in code (never in prompts).
// Any public website may be tested. What is blocked is only the server's own
// network: localhost, private ranges, link-local and cloud metadata addresses,
// so the tool can't be used to probe the machine it runs on (SSRF).
import { lookup } from "node:dns/promises";
import net from "node:net";

export class UnsafeUrlError extends Error {}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0;
}

function inCidr4(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_V4 = [
  "0.0.0.0/8", // "this" network
  "10.0.0.0/8", // RFC1918
  "100.64.0.0/10", // carrier-grade NAT
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local, incl. 169.254.169.254 cloud metadata
  "172.16.0.0/12", // RFC1918
  "192.0.0.0/24", // IETF protocol assignments
  "192.168.0.0/16", // RFC1918
  "198.18.0.0/15", // benchmarking
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved + broadcast
];

function blockedV4(): readonly string[] {
  // Some trusted proxies (and a few corporate VPNs) answer every lookup with
  // 198.18.0.0/15, the benchmarking range. Leave it blocked unless that env is set.
  if (process.env.SSRF_ALLOW_BENCHMARK_IPS === "1") return BLOCKED_V4.filter((cidr) => cidr !== "198.18.0.0/15");
  return BLOCKED_V4;
}

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return blockedV4().some((c) => inCidr4(ip, c));
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedIp(mapped[1]);
    if (/^f[cd]/.test(v)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(v)) return true; // fe80::/10 link-local
    if (/^ff/.test(v)) return true; // multicast
    return false;
  }
  return true; // not an IP at all: refuse
}

/** Syntax check: http/https only, no credentials, no odd ports. */
export function parseTargetUrl(raw: string): URL {
  let input = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = `https://${input}`;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("That doesn't look like a valid web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http and https addresses can be tested.");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("Addresses with embedded usernames or passwords aren't allowed.");
  }
  if (url.port && !["80", "443", "8080", "8443"].includes(url.port)) {
    throw new UnsafeUrlError("Only standard web ports (80, 443, 8080, 8443) are allowed.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new UnsafeUrlError("Local and internal addresses can't be tested.");
  }
  if (net.isIP(host) && isBlockedIp(host)) {
    throw new UnsafeUrlError("Private or internal network addresses can't be tested.");
  }
  return url;
}

const dnsCache = new Map<string, Promise<boolean>>();

/** A lookup that does not answer in time must not stall the page load. */
export function withDeadline<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export const DNS_LOOKUP_MS = 2_000;

/** A timed-out lookup is not public. One retry, then closed. */
export function decideLookup(attempts: readonly (boolean | null)[]): boolean {
  for (const value of attempts) if (value !== null) return value;
  return false;
}

/** Resolve every address of the host; safe only if all are public. Cached per run. */
export function hostIsPublic(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return Promise.resolve(!isBlockedIp(host));
  let p = dnsCache.get(host);
  if (!p) {
    const once = () =>
      withDeadline(
        lookup(host, { all: true })
          .then((addrs) => addrs.length > 0 && addrs.every((a) => !isBlockedIp(a.address)))
          .catch(() => false),
        DNS_LOOKUP_MS,
        null,
      );
    p = once().then(async (first) => decideLookup([first, first === null ? await once() : first]));
    dnsCache.set(host, p);
    setTimeout(() => dnsCache.delete(host), 60_000).unref();
  }
  return p;
}

/** Full pre-flight: syntax + DNS. Throws UnsafeUrlError with a user-facing message. */
export async function preflight(raw: string): Promise<URL> {
  const url = parseTargetUrl(raw);
  const ok = await hostIsPublic(url.hostname);
  if (!ok) {
    throw new UnsafeUrlError(
      "We couldn't resolve that address to a public website (it may not exist, or it points to a private network).",
    );
  }
  return url;
}
