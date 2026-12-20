import { scriptedResult } from "./scripted-result.ts";
import type { ScriptedCheckResult, ScriptedFailure } from "./types.ts";

export interface SiteNavLink {
  href: string;
  name: string;
}

export interface SiteHelpLink {
  href: string;
  name: string;
  region: string;
  order: number;
}

export interface SiteControl {
  key: string;
  name: string;
  selector: string;
}

export interface SitePageSample {
  url: string;
  navLinks: SiteNavLink[];
  hasPrimaryNav: boolean;
  hasSearch: boolean;
  hasFooterNav: boolean;
  hasSitemap: boolean;
  hasBreadcrumbs: boolean;
  helpLinks: SiteHelpLink[];
  controls: SiteControl[];
}

function norm(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function hrefKey(href: string): string {
  try {
    const url = new URL(href);
    url.hash = "";
    if (url.pathname !== "/" && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    return url.toString();
  } catch {
    return href;
  }
}

export function checkMultipleWays(pages: readonly SitePageSample[], siteUrl: string): ScriptedCheckResult {
  if (pages.length === 0) {
    return scriptedResult({
      id: "multiple-ways",
      criterionIds: ["2.4.5"],
      url: siteUrl,
      outcome: "unevaluated",
      detail: "No sampled pages were available to look for multiple ways to locate content.",
    });
  }
  const ways = new Set<string>();
  for (const page of pages) {
    if (page.hasPrimaryNav && page.navLinks.length >= 2) ways.add("primary navigation");
    if (page.hasSearch) ways.add("site search");
    if (page.hasFooterNav) ways.add("footer links");
    if (page.hasSitemap) ways.add("sitemap");
    if (page.hasBreadcrumbs) ways.add("breadcrumbs");
  }
  const found = [...ways];
  if (found.length >= 2) {
    return scriptedResult({
      id: "multiple-ways",
      criterionIds: ["2.4.5"],
      url: siteUrl,
      outcome: "passed",
      detail: `The sampled pages expose at least two ways to locate content: ${found.join(", ")}.`,
      elementsTested: pages.length,
      elementsFailed: 0,
    });
  }
  return scriptedResult({
    id: "multiple-ways",
    criterionIds: ["2.4.5"],
    url: siteUrl,
    outcome: "failed",
    detail:
      found.length === 0
        ? "No primary navigation, site search, footer links, sitemap, or breadcrumbs were found on the sampled pages."
        : `Only one way to locate pages was found (${found[0]}). WCAG 2.4.5 needs more than one way unless the page is a step in a process.`,
    impact: "moderate",
    failures: [
      {
        selector: "",
        html: "",
        detail: `Ways found: ${found.join(", ") || "none"}.`,
      },
    ],
    elementsTested: pages.length,
    elementsFailed: 1,
  });
}

export function checkConsistentNavigation(pages: readonly SitePageSample[], siteUrl: string): ScriptedCheckResult {
  const withNav = pages.filter((p) => p.navLinks.length >= 2);
  if (withNav.length < 2) {
    return scriptedResult({
      id: "consistent-navigation",
      criterionIds: ["3.2.3"],
      url: siteUrl,
      outcome: "unevaluated",
      detail: "Fewer than two sampled pages exposed a comparable primary navigation, so relative order could not be compared.",
    });
  }
  const failures: ScriptedFailure[] = [];
  const baseline = withNav[0];
  const baselineOrder = baseline.navLinks.map((l) => hrefKey(l.href));
  for (const page of withNav.slice(1)) {
    const order = page.navLinks.map((l) => hrefKey(l.href));
    const shared = baselineOrder.filter((href) => order.includes(href));
    if (shared.length < 2) continue;
    const pageShared = order.filter((href) => shared.includes(href));
    if (pageShared.join("|") !== shared.join("|")) {
      failures.push({
        selector: "nav",
        html: "",
        detail: `Primary navigation order on ${page.url} differs from ${baseline.url} for shared links.`,
      });
    }
  }
  if (failures.length === 0) {
    return scriptedResult({
      id: "consistent-navigation",
      criterionIds: ["3.2.3"],
      url: siteUrl,
      outcome: "passed",
      detail: `Shared primary navigation links kept the same relative order across ${withNav.length} sampled page(s).`,
      elementsTested: withNav.length,
      elementsFailed: 0,
    });
  }
  return scriptedResult({
    id: "consistent-navigation",
    criterionIds: ["3.2.3"],
    url: siteUrl,
    outcome: "failed",
    detail: `Primary navigation order changed across sampled pages. ${failures.length} instance(s).`,
    impact: "moderate",
    failures,
    elementsTested: withNav.length,
    elementsFailed: failures.length,
  });
}

export function checkConsistentIdentification(pages: readonly SitePageSample[], siteUrl: string): ScriptedCheckResult {
  if (pages.length < 2) {
    return scriptedResult({
      id: "consistent-identification",
      criterionIds: ["3.2.4"],
      url: siteUrl,
      outcome: "unevaluated",
      detail: "Fewer than two sampled pages were available to compare repeated controls.",
    });
  }
  const byKey = new Map<string, { name: string; url: string; selector: string }[]>();
  for (const page of pages) {
    const seen = new Set<string>();
    for (const control of page.controls) {
      if (!control.key || !norm(control.name) || seen.has(control.key)) continue;
      seen.add(control.key);
      const list = byKey.get(control.key) ?? [];
      list.push({ name: control.name, url: page.url, selector: control.selector });
      byKey.set(control.key, list);
    }
  }
  const failures: ScriptedFailure[] = [];
  let compared = 0;
  for (const [key, rows] of byKey) {
    const urls = new Set(rows.map((r) => r.url));
    if (urls.size < 2) continue;
    compared += 1;
    const names = new Set(rows.map((r) => norm(r.name)));
    if (names.size < 2) continue;
    failures.push({
      selector: rows[0].selector,
      html: "",
      detail: `Control “${key}” is identified as ${[...names].map((n) => `“${n}”`).join(" vs ")} on different sampled pages.`,
    });
  }
  if (compared === 0) {
    return scriptedResult({
      id: "consistent-identification",
      criterionIds: ["3.2.4"],
      url: siteUrl,
      outcome: "unevaluated",
      detail: "No repeated destination or common action control appeared on more than one sampled page.",
    });
  }
  if (failures.length === 0) {
    return scriptedResult({
      id: "consistent-identification",
      criterionIds: ["3.2.4"],
      url: siteUrl,
      outcome: "passed",
      detail: `Repeated controls kept consistent accessible names across sampled pages (${compared} compared).`,
      elementsTested: compared,
      elementsFailed: 0,
    });
  }
  return scriptedResult({
    id: "consistent-identification",
    criterionIds: ["3.2.4"],
    url: siteUrl,
    outcome: "failed",
    detail: `Repeated controls used inconsistent accessible names. ${failures.length} instance(s).`,
    impact: "moderate",
    failures,
    elementsTested: compared,
    elementsFailed: failures.length,
  });
}

export function checkConsistentHelp(pages: readonly SitePageSample[], siteUrl: string): ScriptedCheckResult {
  const withHelp = pages.filter((p) => p.helpLinks.length > 0);
  if (withHelp.length === 0) {
    return scriptedResult({
      id: "consistent-help",
      criterionIds: ["3.2.6"],
      url: siteUrl,
      outcome: "inapplicable",
      detail: "No help, contact, support, FAQ, or chat links were found on the sampled pages.",
      elementsTested: pages.length,
      elementsFailed: 0,
    });
  }
  if (pages.length < 2) {
    return scriptedResult({
      id: "consistent-help",
      criterionIds: ["3.2.6"],
      url: siteUrl,
      outcome: "unevaluated",
      detail: "Help links were found, but fewer than two pages were sampled, so relative placement could not be compared.",
    });
  }
  const failures: ScriptedFailure[] = [];
  const keyOf = (link: SiteHelpLink) => `${link.region}:${hrefKey(link.href) || norm(link.name)}`;
  const repeated = new Map<string, number>();
  for (const page of withHelp) {
    for (const key of new Set(page.helpLinks.map(keyOf))) {
      repeated.set(key, (repeated.get(key) ?? 0) + 1);
    }
  }
  const sharedKeys = [...repeated.entries()].filter(([, n]) => n >= 2).map(([key]) => key);
  if (sharedKeys.length === 0) {
    return scriptedResult({
      id: "consistent-help",
      criterionIds: ["3.2.6"],
      url: siteUrl,
      outcome: "passed",
      detail: "Help links were found, but no help mechanism was repeated across sampled pages, so relative order did not apply.",
      elementsTested: pages.length,
      elementsFailed: 0,
    });
  }
  const baseline = withHelp.find((p) => sharedKeys.every((key) => p.helpLinks.some((h) => keyOf(h) === key))) ?? withHelp[0];
  const baselineOrder = baseline.helpLinks.map(keyOf).filter((key) => sharedKeys.includes(key));
  for (const page of withHelp) {
    if (page === baseline) continue;
    const order = page.helpLinks.map(keyOf).filter((key) => sharedKeys.includes(key) && baselineOrder.includes(key));
    const expected = baselineOrder.filter((key) => order.includes(key));
    if (order.join("|") !== expected.join("|")) {
      failures.push({
        selector: "",
        html: "",
        detail: `Repeated help mechanisms on ${page.url} are not in the same relative order as on ${baseline.url}.`,
      });
    }
    const regionMismatch = page.helpLinks.some((link) => {
      const key = keyOf(link);
      if (!sharedKeys.includes(key)) return false;
      const base = baseline.helpLinks.find((h) => keyOf(h) === key);
      return Boolean(base && base.region !== link.region);
    });
    if (regionMismatch) {
      failures.push({
        selector: "",
        html: "",
        detail: `A repeated help mechanism on ${page.url} is in a different page region than on ${baseline.url}.`,
      });
    }
  }
  if (failures.length === 0) {
    return scriptedResult({
      id: "consistent-help",
      criterionIds: ["3.2.6"],
      url: siteUrl,
      outcome: "passed",
      detail: "Help mechanisms kept the same relative placement and order on the sampled pages.",
      elementsTested: pages.length,
      elementsFailed: 0,
    });
  }
  return scriptedResult({
    id: "consistent-help",
    criterionIds: ["3.2.6"],
    url: siteUrl,
    outcome: "failed",
    detail: `Help mechanisms were not repeated in a consistent place or order. ${failures.length} instance(s).`,
    impact: "moderate",
    failures,
    elementsTested: pages.length,
    elementsFailed: failures.length,
  });
}

export function runSiteChecks(pages: readonly SitePageSample[], siteUrl: string): ScriptedCheckResult[] {
  return [
    checkMultipleWays(pages, siteUrl),
    checkConsistentNavigation(pages, siteUrl),
    checkConsistentIdentification(pages, siteUrl),
    checkConsistentHelp(pages, siteUrl),
  ];
}

export function collectSiteSampleScript(): string {
  return `(() => {
    const cssPath = (el) => {
      if (!(el instanceof Element)) return "";
      if (el.id) return "#" + CSS.escape(el.id);
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 4) {
        let part = node.tagName.toLowerCase();
        const parent = node.parentElement;
        if (parent) {
          const same = [...parent.children].filter((c) => c.tagName === node.tagName);
          if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
        }
        parts.unshift(part);
        node = parent;
      }
      return parts.join(" > ");
    };
    const visible = (el) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    const accName = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
    const navRoot = document.querySelector("header nav, nav[aria-label], [role=navigation], header, nav");
    const navLinks = [...(navRoot ? navRoot.querySelectorAll("a[href]") : [])].filter(visible).slice(0, 20).map((a) => ({
      href: a.href,
      name: accName(a).slice(0, 80),
    })).filter((l) => l.name);
    const hasPrimaryNav = Boolean(navRoot && navLinks.length >= 2);
    const hasSearch = Boolean(document.querySelector("input[type=search], [role=search], form[action*='search' i], input[name*='search' i], input[placeholder*='search' i]"));
    const footer = document.querySelector("footer, [role=contentinfo]");
    const hasFooterNav = Boolean(footer && [...footer.querySelectorAll("a[href]")].filter(visible).length >= 2);
    const hasSitemap = [...document.querySelectorAll("a[href]")].some((a) => /sitemap/i.test(a.href + " " + accName(a)));
    const hasBreadcrumbs = Boolean(document.querySelector("nav[aria-label*='breadcrumb' i], .breadcrumb, .breadcrumbs, [class*='breadcrumb' i]"));
    const helpRe = /\\b(help|contact|support|faq|chat|customer service|get in touch)\\b/i;
    const regionOf = (el) => {
      if (el.closest("header, [role=banner]")) return "header";
      if (el.closest("footer, [role=contentinfo]")) return "footer";
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.position === "sticky") return "floating";
      return "body";
    };
    const helpLinks = [...document.querySelectorAll("a[href], button")].filter(visible).filter((el) => helpRe.test(accName(el) + " " + (el.getAttribute("href") || ""))).slice(0, 12).map((el, order) => ({
      href: el.href || "",
      name: accName(el).slice(0, 80),
      region: regionOf(el),
      order,
    }));
    const actionKey = (el) => {
      const name = accName(el).toLowerCase();
      const href = el.href || "";
      if (/search/.test(name + href)) return "action:search";
      if (/\\bcart\\b|basket|bag/.test(name + href)) return "action:cart";
      if (/log\\s*in|sign\\s*in|account/.test(name + href)) return "action:account";
      if (/^home$/.test(name) || /\\/$/.test(href) && /home/.test(name)) return "action:home";
      return "";
    };
    const controls = [];
    for (const el of [...document.querySelectorAll("a[href], button")].filter(visible).slice(0, 60)) {
      const name = accName(el).slice(0, 80);
      if (!name) continue;
      if (el.href) controls.push({ key: "href:" + el.href, name, selector: cssPath(el) });
      const action = actionKey(el);
      if (action) controls.push({ key: action, name, selector: cssPath(el) });
    }
    return {
      url: location.href,
      navLinks,
      hasPrimaryNav,
      hasSearch,
      hasFooterNav,
      hasSitemap,
      hasBreadcrumbs,
      helpLinks,
      controls,
    };
  })()`;
}
