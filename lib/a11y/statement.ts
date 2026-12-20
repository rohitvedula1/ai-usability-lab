import type { A11yFinding, StatementCheck, StatementRequirement } from "./types.ts";

export const STATEMENT_PATHS = [
  "/accessibility",
  "/accessibility-statement",
  "/accessibilitystatement",
  "/access",
  "/a11y",
];

const LINK_RE = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

export function extractAccessibilityLinks(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(LINK_RE)) {
    const href = match[1];
    const text = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const hay = `${href} ${text}`.toLowerCase();
    if (!/accessib/.test(hay)) continue;
    try {
      const abs = new URL(href, baseUrl).toString();
      if (!seen.has(abs)) {
        seen.add(abs);
        found.push(abs);
      }
    } catch {
      /* ignore bad hrefs */
    }
  }
  return found;
}

export function standardStatementUrls(origin: string): string[] {
  return STATEMENT_PATHS.map((path) => new URL(path, origin).toString());
}

function has(html: string, pattern: RegExp): boolean {
  return pattern.test(html.replace(/<[^>]+>/g, " "));
}

export function evaluateStatementHtml(html: string): StatementRequirement[] {
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const checks: { id: string; label: string; pattern: RegExp }[] = [
    {
      id: "compliance-status",
      label: "Compliance status (fully, partially, or not compliant with WCAG)",
      pattern:
        /(fully|partially|not)\s+compliant[\s\S]{0,120}(WCAG|Web Content Accessibility Guidelines)|(WCAG|Web Content Accessibility Guidelines)[\s\S]{0,120}(fully|partially|not)\s+compliant/i,
    },
    {
      id: "non-accessible-content",
      label: "Non-accessible content",
      pattern: /non-accessible content|non accessible content|non-compliance/i,
    },
    {
      id: "preparation-date",
      label: "Preparation or review date",
      pattern: /(prepared on|last reviewed|preparation of this accessibility statement|this statement was prepared)/i,
    },
    {
      id: "feedback-contact",
      label: "Feedback and contact details",
      pattern: /(feedback|contact).{0,200}(@|email|form|telephone|phone)|report an accessibility problem/i,
    },
    {
      id: "enforcement",
      label: "Enforcement procedure",
      pattern: /enforcement procedure|Equality and Human Rights Commission|EHRC|Equality Advisory and Support Service|EASS|Equalities Commission for Northern Ireland|ECNI/i,
    },
  ];
  return checks.map((check) => {
    const met = has(text, check.pattern);
    return {
      id: check.id,
      label: check.label,
      met,
      evidence: met ? "Matching wording was found on the statement page." : "Required GOV.UK model wording was not found.",
    };
  });
}

export function summariseStatementCheck(input: {
  found: boolean;
  url: string | null;
  source: StatementCheck["source"];
  html?: string;
}): StatementCheck {
  if (!input.found || !input.html) {
    return {
      found: false,
      url: input.url,
      source: "none",
      requirements: evaluateStatementHtml("").map((r) => ({ ...r, met: false, evidence: "No accessibility statement was found." })),
      metCount: 0,
      total: 5,
      summary: "No accessibility statement was found via footer or navigation links, or via standard paths such as /accessibility and /accessibility-statement.",
    };
  }
  const requirements = evaluateStatementHtml(input.html);
  const metCount = requirements.filter((r) => r.met).length;
  return {
    found: true,
    url: input.url,
    source: input.source,
    requirements,
    metCount,
    total: requirements.length,
    summary: `Accessibility statement found at ${input.url}. ${metCount} of ${requirements.length} GOV.UK model requirements were present.`,
  };
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export function draftGovUkStatement(input: {
  siteName: string;
  siteUrl: string;
  generatedAt: string;
  testedUrls: string[];
  findings: readonly A11yFinding[];
}): string {
  const date = formatDate(input.generatedAt);
  const failing = input.findings;
  const status =
    failing.length === 0
      ? "partially compliant"
      : failing.some((f) => f.severity >= 4)
        ? "not compliant"
        : "partially compliant";
  const statusSentence =
    status === "not compliant"
      ? `This website is not compliant with the Web Content Accessibility Guidelines version 2.2 AA standard. The non-compliances are listed below.`
      : `This website is partially compliant with the Web Content Accessibility Guidelines version 2.2 AA standard, due to the non-compliances listed below.`;

  const issues =
    failing.length === 0
      ? "Automated and scripted checks on the tested pages did not record a confirmed failure. A full manual evaluation, including assistive technology, has not been completed, so this draft does not claim full compliance."
      : failing
          .map((f, i) => {
            const criteria = f.wcagIds.join(", ") || "unmapped";
            const detail = f.help && f.help !== f.title ? ` ${f.help}` : "";
            return `${i + 1}. ${f.title} (WCAG ${criteria}; ${f.standards.en301549}; ${f.standards.section508}). Seen on ${f.pageUrl}.${detail}`;
          })
          .join("\n");

  return [
    `# Accessibility statement`,
    ``,
    `[Name of organisation] is committed to making its website accessible, in accordance with the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018.`,
    ``,
    `This accessibility statement applies to ${input.siteUrl}.`,
    ``,
    `## Compliance status`,
    ``,
    statusSentence,
    ``,
    `## Non-accessible content`,
    ``,
    `The content listed below is non-accessible for the following reason(s):`,
    ``,
    `### non-compliance with the accessibility regulations`,
    ``,
    issues,
    ``,
    `## Preparation of this accessibility statement`,
    ``,
    `This statement was prepared on ${date}.`,
    ``,
    `This draft was prepared from an automated and scripted evaluation of the following pages: ${input.testedUrls.join(", ") || input.siteUrl}. It is not a substitute for a full evaluation, including assistive-technology testing.`,
    ``,
    `The statement was last reviewed on ${date}.`,
    ``,
    `## Feedback and contact information`,
    ``,
    `If you need information on this website in a different format, or if you find any accessibility problems, contact [accessibility contact name] at [email address] or [telephone].`,
    ``,
    `We aim to reply within [number] working days.`,
    ``,
    `## Enforcement procedure`,
    ``,
    `The Equality and Human Rights Commission (EHRC) is responsible for enforcing the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (the ‘accessibility regulations’).`,
    ``,
    `If you’re not happy with how we respond to your complaint, contact the Equality Advisory and Support Service (EASS) (https://www.equalityadvisoryservice.com/).`,
    ``,
    `If your organisation is based in Northern Ireland, refer users to the Equalities Commission for Northern Ireland (ECNI) instead of the EASS and EHRC.`,
    ``,
    `---`,
    `Draft generated by AI Usability Lab from audit findings. Edit organisation name, contact details, and any disproportionate-burden or out-of-scope claims before publishing.`,
  ].join("\n");
}
