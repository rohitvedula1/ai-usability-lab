// Registrable-domain checks for "stay on the target site and its subdomains".
// A short public-suffix list covers the multi-label endings we actually see.
// IPs are compared literally. This is not a full PSL.

const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk",
  "co.in", "com.in", "org.in", "net.in", "gen.in", "firm.in", "ind.in",
  "com.au", "net.au", "org.au", "co.nz", "com.br", "com.mx", "co.za",
  "co.jp", "com.sg", "com.tr", "co.kr", "com.hk", "com.tw", "co.id",
  "com.ar", "com.co", "co.il", "com.ng", "com.pk", "com.ph", "com.my",
]);

export function hostnameOf(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
      return new URL(raw).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    }
  } catch {
    return null;
  }
  return raw.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

function isIp(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(":");
}

/** eTLD+1-style site key. `www.oyorooms.com` and `auth.oyorooms.com` share one. */
export function registrableDomain(hostname: string): string {
  const host = hostnameOf(hostname) ?? hostname.toLowerCase();
  if (isIp(host)) return host;
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join(".");
  return lastTwo;
}

export function sameSite(urlOrHost: string, pinnedHost: string): boolean {
  const a = hostnameOf(urlOrHost);
  const b = hostnameOf(pinnedHost);
  if (!a || !b) return false;
  return registrableDomain(a) === registrableDomain(b);
}
