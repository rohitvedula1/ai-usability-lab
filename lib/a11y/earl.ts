import type {
  AccessibilityReport,
  ConformanceRow,
  EarlExport,
  EarlOutcome,
  SamplingPlan,
} from "./types.ts";
import { WCAG_22_AA } from "./wcag22.ts";

const EARL_CONTEXT = {
  earl: "http://www.w3.org/ns/earl#",
  dct: "http://purl.org/dc/terms/",
  sch: "https://schema.org/",
  WCAG2: "http://www.w3.org/TR/WCAG22/#",
  WCAGEM: "http://www.w3.org/TR/WCAG-EM/#",
};

export function conformanceToEarl(term: ConformanceRow["conformance"]): EarlOutcome {
  if (term === "Supports") return "passed";
  if (term === "Does not support" || term === "Partially supports") return "failed";
  if (term === "Not applicable") return "inapplicable";
  return "untested";
}

export function earlOutcomeIri(outcome: EarlOutcome): string {
  return `earl:${outcome}`;
}

function criterionAssertion(row: ConformanceRow, subject: string, incomplete: boolean) {
  const outcome: EarlOutcome = incomplete && row.conformance === "Not evaluated" ? "cantTell" : conformanceToEarl(row.conformance);
  return {
    "@type": "earl:Assertion",
    "earl:assertedBy": "_:aiul",
    "earl:subject": subject,
    "earl:mode": row.method === "manual" ? "manual" : "automatic",
    "earl:test": {
      "@type": "earl:TestCriterion",
      "dct:title": `WCAG 2.2 ${row.criterionId} ${row.name}`,
      "dct:isPartOf": [{ "dct:title": `WCAG 2: ${row.criterionId}` }],
    },
    "earl:result": {
      "@type": "earl:TestResult",
      "earl:outcome": earlOutcomeIri(outcome),
      "dct:description": row.remarks,
    },
  };
}

function testAssertion(input: {
  title: string;
  criterionIds: string[];
  outcome: EarlOutcome;
  description: string;
  subject: string;
  mode: string;
}) {
  return {
    "@type": "earl:Assertion",
    "earl:assertedBy": "_:aiul",
    "earl:subject": input.subject,
    "earl:mode": input.mode,
    "earl:test": {
      "@type": "earl:TestCriterion",
      "dct:title": input.title,
      "dct:isPartOf": input.criterionIds.map((id) => ({ "dct:title": `WCAG 2: ${id}` })),
    },
    "earl:result": {
      "@type": "earl:TestResult",
      "earl:outcome": earlOutcomeIri(input.outcome),
      "dct:description": input.description,
    },
  };
}

function samplePages(plan: SamplingPlan, category: "structured" | "random") {
  return plan.pages
    .filter((p) => p.category === category)
    .map((p) => ({
      "@type": ["earl:TestSubject", "sch:WebPage"],
      "@id": p.url,
      "dct:title": p.role,
      "dct:description": p.rationale,
      "dct:source": p.url,
      "reporter:tested": p.role !== "pdf",
    }));
}

/**
 * EARL JSON-LD for per-criterion and per-test outcomes, plus a WCAG-EM Report Tool
 * Evaluation document that can be loaded by that tool.
 */
export function buildEarlExport(report: Omit<AccessibilityReport, "earl"> & { earl?: EarlExport }): EarlExport {
  const incompleteCriteria = new Set(
    report.conformance.rows.filter((r) => /incomplete|needs review/i.test(r.remarks)).map((r) => r.criterionId),
  );

  const websiteAssertions = report.conformance.rows.map((row) =>
    criterionAssertion(row, report.targetUrl, incompleteCriteria.has(row.criterionId)),
  );

  const graph: Record<string, unknown>[] = [
    {
      "@type": "earl:Assertor",
      "@id": "_:aiul",
      "dct:title": "AI Usability Lab",
      "earl:name": "AI Usability Lab accessibility pipeline",
    },
  ];

  const subjects = new Map<string, Record<string, unknown>[]>();
  const add = (url: string, assertion: Record<string, unknown>) => {
    const list = subjects.get(url) ?? [];
    list.push(assertion);
    subjects.set(url, list);
  };

  for (const assertion of websiteAssertions) add(report.targetUrl, assertion);

  for (const page of report.pages) {
    add(
      page.url,
      testAssertion({
        title: `page-view ${page.viewport}`,
        criterionIds: [],
        outcome: "passed",
        description: `Audited ${page.url} at ${page.viewport}.`,
        subject: page.url,
        mode: "automatic",
      }),
    );
  }

  for (const finding of report.findings) {
    add(
      finding.pageUrl,
      testAssertion({
        title: finding.ruleId,
        criterionIds: finding.wcagIds,
        outcome: "failed",
        description: finding.help,
        subject: finding.pageUrl,
        mode: finding.method === "manual" ? "manual" : "automatic",
      }),
    );
  }

  for (const row of report.conformance.rows) {
    if (row.conformance === "Supports") {
      add(
        report.targetUrl,
        testAssertion({
          title: `criterion-${row.criterionId}`,
          criterionIds: [row.criterionId],
          outcome: "passed",
          description: row.remarks,
          subject: report.targetUrl,
          mode: row.method === "manual" ? "manual" : "automatic",
        }),
      );
    }
    if (row.conformance === "Not applicable") {
      add(
        report.targetUrl,
        testAssertion({
          title: `criterion-${row.criterionId}`,
          criterionIds: [row.criterionId],
          outcome: "inapplicable",
          description: row.remarks,
          subject: report.targetUrl,
          mode: "automatic",
        }),
      );
    }
    if (row.conformance === "Not evaluated") {
      add(
        report.targetUrl,
        testAssertion({
          title: `criterion-${row.criterionId}`,
          criterionIds: [row.criterionId],
          outcome: incompleteCriteria.has(row.criterionId) ? "cantTell" : "untested",
          description: row.remarks,
          subject: report.targetUrl,
          mode: "automatic",
        }),
      );
    }
  }

  if (report.aiJudgement.status !== "evaluated") {
    add(
      report.targetUrl,
      testAssertion({
        title: "ai-judgement-alt-text",
        criterionIds: ["1.1.1"],
        outcome: "untested",
        description: report.aiJudgement.reason,
        subject: report.targetUrl,
        mode: "automatic",
      }),
    );
    add(
      report.targetUrl,
      testAssertion({
        title: "ai-judgement-link-purpose",
        criterionIds: ["2.4.4"],
        outcome: "untested",
        description: report.aiJudgement.reason,
        subject: report.targetUrl,
        mode: "automatic",
      }),
    );
  } else {
    for (const item of report.aiJudgement.items) {
      add(
        item.pageUrl,
        testAssertion({
          title: item.kind === "alt-text" ? "ai-alt-text-quality" : "ai-link-purpose",
          criterionIds: item.kind === "alt-text" ? ["1.1.1"] : ["2.4.4"],
          outcome: item.verdict === "poor" ? "failed" : item.verdict === "skipped" ? "untested" : "passed",
          description: item.reason,
          subject: item.pageUrl,
          mode: "automatic",
        }),
      );
    }
  }

  for (const [source, assertions] of subjects) {
    graph.push({
      "@type": "earl:TestSubject",
      "@id": source,
      "dct:source": source,
      "earl:assertions": assertions,
    });
  }

  const jsonld = {
    "@context": EARL_CONTEXT,
    "@graph": graph,
  };

  const step4 = report.conformance.rows.map((row) => {
    const outcome = incompleteCriteria.has(row.criterionId) && row.conformance === "Not evaluated"
      ? "earl:cantTell"
      : earlOutcomeIri(conformanceToEarl(row.conformance));
    return {
      "@type": "earl:Assertion",
      "earl:test": `WCAG2:${wcagSlug(row.criterionId)}`,
      "earl:assertedBy": "_:evaluator",
      "earl:subject": report.targetUrl,
      "earl:result": {
        "@type": "earl:TestResult",
        "earl:outcome": outcome,
        "dct:description": `${row.conformance}. ${row.remarks}`,
      },
      "earl:mode": row.method === "manual" ? "manual" : "automatic",
    };
  });

  const wcagEm = {
    "@context": {
      "@vocab": "http://www.w3.org/TR/WCAG-EM/#",
      WCAG2: "http://www.w3.org/TR/WCAG20/#",
      dct: "http://purl.org/dc/terms/",
      sch: "https://schema.org/",
      earl: "http://www.w3.org/ns/earl#",
      reporter: "http://www.w3.org/WAI/report-tool/",
    },
    "@type": "Evaluation",
    "@language": "en",
    "dct:title": `Accessibility evaluation of ${report.targetUrl}`,
    "dct:summary": `${report.specVersion} ${report.scores.aiul.value} (${report.scores.aiul.grade}). ${report.scores.coverage.line}.`,
    "dct:creator": "AI Usability Lab",
    "dct:date": report.generatedAt.slice(0, 10),
    step1: {
      "@type": "EvaluationScope",
      "WCAG2:set-of-web-pagesdef": {
        "@type": ["earl:TestSubject", "sch:WebSite"],
        "@id": report.targetUrl,
        step1a: `Public pages sampled from ${report.targetUrl}`,
        "sch:name": report.targetUrl,
      },
      step1b: "http://www.w3.org/WAI/WCAG2AA-Conformance",
      step1c: "Automated axe-core, scripted checks, and optional AI judgement. No assistive-technology baseline.",
      step1d: "Partial conformance snapshot. Criteria the pipeline cannot test are untested.",
    },
    step2a: report.sampling.pages.filter((p) => p.role === "homepage").map((p) => p.url).join(", "),
    step2b: report.sampling.pages.filter((p) => p.role === "form" || p.role === "journey").map((p) => p.url).join(", "),
    step2c: report.sampling.pages.filter((p) => p.role === "template" || p.role === "pdf").map((p) => `${p.role}: ${p.url}`).join("; "),
    step2e: report.sampling.rationale,
    step3a: {
      "@type": "Sample",
      "WCAG2:webpagedef": samplePages(report.sampling, "structured"),
    },
    step3b: {
      "@type": "Sample",
      "WCAG2:webpagedef": samplePages(report.sampling, "random"),
    },
    step4,
    step5b: "Generated by AI Usability Lab. Import the EARL JSON-LD graph in WCAG-EM Report Tool step 4, or load this Evaluation document.",
  };

  return { jsonld, wcagEm };
}

const SLUGS: Record<string, string> = {
  "1.1.1": "text-equiv-all",
  "1.2.1": "media-equiv-av-only-alt",
  "1.2.2": "media-equiv-captions",
  "1.2.3": "media-equiv-audio-desc",
  "1.3.1": "content-structure-separation-programmatic",
  "1.3.2": "content-structure-separation-sequence",
  "1.3.3": "content-structure-separation-understanding",
  "1.4.1": "visual-audio-contrast-without-color",
  "1.4.2": "visual-audio-contrast-dis-audio",
  "2.1.1": "keyboard-operation-keyboard-operable",
  "2.1.2": "keyboard-operation-trapping",
  "2.1.4": "character-key-shortcuts",
  "2.2.1": "time-limits-required-behaviors",
  "2.2.2": "time-limits-pause",
  "2.3.1": "seizure-does-not-violate",
  "2.4.1": "navigation-mechanisms-skip",
  "2.4.2": "navigation-mechanisms-title",
  "2.4.3": "navigation-mechanisms-focus-order",
  "2.4.4": "navigation-mechanisms-refs",
  "2.5.1": "pointer-gestures",
  "2.5.2": "pointer-cancellation",
  "2.5.3": "label-in-name",
  "2.5.4": "motion-actuation",
  "3.1.1": "meaning-doc-lang-id",
  "3.2.1": "consistent-behavior-receive-focus",
  "3.2.2": "consistent-behavior-unpredictable-change",
  "3.2.6": "consistent-help",
  "3.3.1": "minimize-error-identified",
  "3.3.2": "minimize-error-cues",
  "3.3.7": "redundant-entry",
  "4.1.2": "ensure-compat-rsv",
  "1.2.4": "media-equiv-real-time-captions",
  "1.2.5": "media-equiv-audio-desc-only",
  "1.3.4": "orientation",
  "1.3.5": "identify-input-purpose",
  "1.4.3": "visual-audio-contrast-contrast",
  "1.4.4": "visual-audio-contrast-scale",
  "1.4.5": "visual-audio-contrast-text-presentation",
  "1.4.10": "reflow",
  "1.4.11": "non-text-contrast",
  "1.4.12": "text-spacing",
  "1.4.13": "content-on-hover-or-focus",
  "2.4.5": "navigation-mechanisms-mult-loc",
  "2.4.6": "navigation-mechanisms-descriptive",
  "2.4.7": "navigation-mechanisms-focus-visible",
  "2.4.11": "focus-not-obscured-minimum",
  "2.5.7": "dragging-movements",
  "2.5.8": "target-size-minimum",
  "3.1.2": "meaning-other-lang-id",
  "3.2.3": "consistent-behavior-consistent-locations",
  "3.2.4": "consistent-behavior-consistent-functionality",
  "3.3.3": "minimize-error-suggestions",
  "3.3.4": "minimize-error-reversible",
  "3.3.8": "accessible-authentication-minimum",
  "4.1.3": "status-messages",
};

function wcagSlug(id: string): string {
  return SLUGS[id] ?? id;
}

export function earlOutcomesPresent(jsonld: Record<string, unknown>): Set<string> {
  const found = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    const outcome = rec["earl:outcome"];
    if (typeof outcome === "string") found.add(outcome.replace(/^earl:/, ""));
    for (const value of Object.values(rec)) walk(value);
  };
  walk(jsonld);
  return found;
}

export function assertEarlShape(jsonld: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (!jsonld["@context"]) errors.push("missing @context");
  const graph = jsonld["@graph"];
  if (!Array.isArray(graph) || graph.length === 0) errors.push("missing @graph");
  const allowed = new Set(["passed", "failed", "inapplicable", "cantTell", "untested"]);
  for (const outcome of earlOutcomesPresent(jsonld)) {
    if (!allowed.has(outcome)) errors.push(`unexpected outcome ${outcome}`);
  }
  if (WCAG_22_AA.length !== 55) errors.push("catalogue drift");
  return errors;
}
