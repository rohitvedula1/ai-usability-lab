import { hostIsPublic, parseTargetUrl } from "../safety.ts";
import {
  extractAccessibilityLinks,
  standardStatementUrls,
  summariseStatementCheck,
} from "./statement.ts";
import type { StatementCheck } from "./types.ts";

async function fetchPublic(url: string): Promise<{ ok: boolean; status: number; html: string; finalUrl: string }> {
  const parsed = parseTargetUrl(url);
  if (!(await hostIsPublic(parsed.hostname))) {
    return { ok: false, status: 0, html: "", finalUrl: parsed.toString() };
  }
  const res = await fetch(parsed, {
    redirect: "follow",
    headers: { "user-agent": "AI-Usability-Lab-a11y/1.0", accept: "text/html" },
    signal: AbortSignal.timeout(12_000),
  });
  const finalUrl = res.url || parsed.toString();
  const finalHost = new URL(finalUrl).hostname;
  if (!(await hostIsPublic(finalHost))) {
    return { ok: false, status: res.status, html: "", finalUrl };
  }
  const html = await res.text();
  return { ok: res.ok, status: res.status, html, finalUrl };
}

export async function checkAccessibilityStatement(siteUrl: string, homepageHtml?: string): Promise<StatementCheck> {
  const origin = new URL(siteUrl).origin;
  let html = homepageHtml ?? "";
  if (!html) {
    try {
      const home = await fetchPublic(siteUrl);
      html = home.html;
    } catch {
      html = "";
    }
  }

  const linked = extractAccessibilityLinks(html, siteUrl);
  for (const url of linked) {
    try {
      const page = await fetchPublic(url);
      if (page.ok && page.html.length > 40) {
        return summariseStatementCheck({ found: true, url: page.finalUrl, source: "link", html: page.html });
      }
    } catch {
      /* try the next candidate */
    }
  }

  for (const url of standardStatementUrls(origin)) {
    try {
      const page = await fetchPublic(url);
      if (page.ok && /accessib/i.test(page.html) && page.html.length > 40) {
        return summariseStatementCheck({ found: true, url: page.finalUrl, source: "standard-path", html: page.html });
      }
    } catch {
      /* try the next path */
    }
  }

  return summariseStatementCheck({ found: false, url: null, source: "none" });
}
