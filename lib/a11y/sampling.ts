import type { SampleCategory, SampleRole, SampledPage, SamplingPlan } from "./types.ts";

export const DEFAULT_SAMPLE_SAFETY_CAP = 30;
export const DISCOVERY_VISIT_CAP = 24;
export const MAX_TEMPLATE_REPRESENTATIVES = 8;

export interface DiscoveredPage {
  url: string;
  title?: string;
  hasForm?: boolean;
  isPdf?: boolean;
  linksTo?: string[];
}

const SKIP_EXT = /\.(css|js|mjs|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|zip|gz|mp4|mp3|xml|json)(\?|$)/i;
const FORM_HINT = /contact|login|log-in|signin|sign-in|signup|sign-up|register|search|checkout|feedback|enquiry|inquiry|subscribe|apply/i;
const LISTING_HINT = /search|results|products?|catalog|shop|blog|news|list|category|collections?/i;
const DETAIL_HINT = /product|item|article|post|detail|book|story|\d{3,}/i;

export function canonicalizeUrl(raw: string, base: string): string | null {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    if (url.pathname !== "/" && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    return url.toString();
  } catch {
    return null;
  }
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export function isPdfUrl(url: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return /\.pdf(\?|$)/i.test(url);
  }
}

export function shouldSkipUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    return SKIP_EXT.test(path);
  } catch {
    return true;
  }
}

/** Group URLs that share a path shape so one representative stands for a template. */
export function templateKey(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname
      .split("/")
      .filter(Boolean)
      .map((part) => {
        if (/^\d+$/.test(part)) return ":id";
        if (/^[0-9a-f]{8,}$/i.test(part)) return ":id";
        if (part.length > 24) return ":slug";
        return part.toLowerCase();
      });
    if (parts.length === 0) return "/";
    if (parts.length === 1) return `/${parts[0]}`;
    return `/${parts[0]}/:rest`;
  } catch {
    return url;
  }
}

export function extractInternalLinks(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi;
  for (const match of html.matchAll(re)) {
    const abs = canonicalizeUrl(match[1], baseUrl);
    if (!abs || !sameOrigin(abs, baseUrl) || shouldSkipUrl(abs) || seen.has(abs)) continue;
    seen.add(abs);
    found.push(abs);
  }
  return found;
}

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pickRandom<T>(items: T[], count: number, rng: () => number): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < count && pool.length > 0) {
    const i = Math.floor(rng() * pool.length);
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

function page(
  url: string,
  category: SampleCategory,
  role: SampleRole,
  rationale: string,
  template?: string,
): SampledPage {
  return { url, category, role, rationale, templateKey: template };
}

/**
 * WCAG-EM-style sample:
 * structured = homepage, distinct templates, a form, a PDF, one multi-step journey;
 * random = 10% of additional discovered internal URLs (minimum 1 when extras exist).
 */
export function selectWcagEmSample(input: {
  homepage: string;
  discovered: readonly DiscoveredPage[];
  sampleCap?: number | null;
  seed?: string;
}): SamplingPlan {
  const homepage = canonicalizeUrl(input.homepage, input.homepage) ?? input.homepage;
  const seed = input.seed ?? homepage;
  const rng = mulberry32(hashSeed(seed));
  const byUrl = new Map<string, DiscoveredPage>();
  byUrl.set(homepage, { url: homepage, title: "Homepage" });
  for (const row of input.discovered) {
    const url = canonicalizeUrl(row.url, homepage);
    if (!url || !sameOrigin(url, homepage) || shouldSkipUrl(url)) continue;
    const prev = byUrl.get(url);
    byUrl.set(url, { ...prev, ...row, url, hasForm: Boolean(prev?.hasForm || row.hasForm), isPdf: Boolean(prev?.isPdf || row.isPdf || isPdfUrl(url)) });
  }

  const all = [...byUrl.values()];
  const structured: SampledPage[] = [];
  const taken = new Set<string>();
  const add = (entry: SampledPage) => {
    if (taken.has(entry.url)) {
      const existing = structured.find((row) => row.url === entry.url);
      if (existing && entry.role !== "template" && entry.role !== "homepage") {
        existing.role = entry.role;
        existing.rationale = `${existing.rationale} ${entry.rationale}`;
      }
      return;
    }
    taken.add(entry.url);
    structured.push(entry);
  };

  add(page(homepage, "structured", "homepage", "WCAG-EM structured sample: the homepage is a common page and the start of most journeys.", templateKey(homepage)));

  const templates = new Map<string, DiscoveredPage>();
  for (const row of all) {
    if (row.isPdf || isPdfUrl(row.url)) continue;
    const key = templateKey(row.url);
    if (key === templateKey(homepage)) continue;
    if (!templates.has(key)) templates.set(key, row);
  }
  let templateSlots = 0;
  for (const [key, row] of templates) {
    if (templateSlots >= MAX_TEMPLATE_REPRESENTATIVES) break;
    add(
      page(
        row.url,
        "structured",
        "template",
        `WCAG-EM structured sample: representative of the distinct page template “${key}”.`,
        key,
      ),
    );
    templateSlots += 1;
  }

  const form =
    all.find((row) => row.hasForm && !taken.has(row.url)) ||
    all.find((row) => FORM_HINT.test(row.url) && !row.isPdf);
  if (form) {
    add(
      page(
        form.url,
        "structured",
        "form",
        "WCAG-EM / GOV.UK structured sample: a form page, so labels, grouping, and error handling can be checked.",
        templateKey(form.url),
      ),
    );
  }

  const pdf = all.find((row) => row.isPdf || isPdfUrl(row.url));
  if (pdf) {
    add(
      page(
        pdf.url,
        "structured",
        "pdf",
        "WCAG-EM / GOV.UK structured sample: a linked PDF document discovered from the site.",
        "pdf",
      ),
    );
  }

  const listing = all.find((row) => LISTING_HINT.test(row.url) && row.url !== homepage && !row.isPdf);
  const detail = all.find(
    (row) =>
      row.url !== homepage &&
      row.url !== listing?.url &&
      !row.isPdf &&
      (DETAIL_HINT.test(row.url) || (listing?.linksTo ?? []).includes(row.url)),
  );
  if (listing) {
    add(
      page(
        listing.url,
        "structured",
        "journey",
        "WCAG-EM structured sample: a step in a representative multi-step journey (listing or results).",
        templateKey(listing.url),
      ),
    );
  }
  if (detail) {
    add(
      page(
        detail.url,
        "structured",
        "journey",
        "WCAG-EM structured sample: a later step in the same journey (detail or content page).",
        templateKey(detail.url),
      ),
    );
  }

  const extras = all.map((row) => row.url).filter((url) => !taken.has(url) && !isPdfUrl(url));
  const randomCount = extras.length === 0 ? 0 : Math.max(1, Math.round(extras.length * 0.1));
  const randomUrls = pickRandom(extras, randomCount, rng);
  const random: SampledPage[] = randomUrls.map((url) =>
    page(
      url,
      "random",
      "random",
      `WCAG-EM random sample: 10% of additional discovered internal URLs (${extras.length} extra page(s) after the structured sample; minimum 1). Seeded from the target URL so a retest can repeat the draw.`,
      templateKey(url),
    ),
  );

  let pages = [...structured, ...random];
  const cap = input.sampleCap == null ? null : Math.max(1, Math.floor(input.sampleCap));
  const applyCap = (limit: number) => {
    if (pages.length <= limit) return;
    const structuredPages = pages.filter((row) => row.category === "structured");
    const randomPages = pages.filter((row) => row.category === "random");
    const keepRandom = randomPages.length > 0 && limit >= 2 ? 1 : 0;
    pages = [...structuredPages.slice(0, Math.max(1, limit - keepRandom)), ...randomPages.slice(0, keepRandom)];
  };
  if (cap != null) applyCap(cap);
  else if (pages.length > DEFAULT_SAMPLE_SAFETY_CAP) applyCap(DEFAULT_SAMPLE_SAFETY_CAP);

  const structuredKept = pages.filter((p) => p.category === "structured");
  const randomKept = pages.filter((p) => p.category === "random");
  return {
    method: "WCAG-EM structured sample plus a 10% random sample of additional discovered internal URLs",
    discoveredCount: all.length,
    structuredCount: structuredKept.length,
    randomCount: randomKept.length,
    sampleCap: cap,
    seed,
    rationale:
      `Discovered ${all.length} internal URL(s). Structured sample covers the homepage, distinct templates, a form if present, a PDF if present, and a multi-step journey when those pages exist. ` +
      `Random sample adds ${randomKept.length} page(s) (10% of extras, minimum 1 when extras exist).` +
      (cap != null ? ` Sample capped at ${cap} for this run.` : ` Safety cap ${DEFAULT_SAMPLE_SAFETY_CAP} pages.`),
    pages,
  };
}

export function homepageOnlyPlan(homepage: string): SamplingPlan {
  const url = canonicalizeUrl(homepage, homepage) ?? homepage;
  return {
    method: "Homepage only (legacy)",
    discoveredCount: 1,
    structuredCount: 1,
    randomCount: 0,
    sampleCap: 1,
    seed: url,
    rationale: "Homepage only.",
    pages: [page(url, "structured", "homepage", "Homepage.", templateKey(url))],
  };
}
