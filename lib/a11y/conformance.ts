import { standardRefs } from "./standards.ts";
import { scriptedOutcome, type A11yFinding, type AxePageResult, type ConformanceRow, type ScriptedCheckResult, type TestMethod } from "./types.ts";
import {
  MEDIA_CRITERIA,
  PIPELINE_CRITERIA,
  WCAG_22_AA,
  criteriaFromAxeTags,
} from "./wcag22.ts";

export const PARTIAL_CONFORMANCE_LABEL = "Partial conformance snapshot" as const;
export const PARTIAL_CONFORMANCE_DISCLAIMER =
  "This is a partial conformance snapshot, not an Accessibility Conformance Report (ACR). " +
  "VPAT 2.5 allows “Not evaluated” only for Level AAA. Criteria this automated and scripted pipeline cannot test are marked Not evaluated here so coverage stays visible.";

interface CriterionEvidence {
  failedPages: Set<string>;
  passedPages: Set<string>;
  incompletePages: Set<string>;
  inapplicablePages: Set<string>;
  methods: Set<TestMethod>;
}

function pageKey(url: string, viewport: string): string {
  return `${url} @ ${viewport}`;
}

function emptyEvidence(): CriterionEvidence {
  return {
    failedPages: new Set(),
    passedPages: new Set(),
    incompletePages: new Set(),
    inapplicablePages: new Set(),
    methods: new Set(),
  };
}

export function buildConformanceTable(input: {
  pages: readonly AxePageResult[];
  findings: readonly A11yFinding[];
  scripted: readonly ScriptedCheckResult[];
  hasMedia: boolean;
}): ConformanceRow[] {
  const evidence = new Map<string, CriterionEvidence>();
  for (const criterion of WCAG_22_AA) evidence.set(criterion.id, emptyEvidence());

  for (const page of input.pages) {
    const key = pageKey(page.url, page.viewport);
    const mark = (
      rules: AxePageResult["passes"],
      bucket: "failedPages" | "passedPages" | "incompletePages" | "inapplicablePages",
    ) => {
      for (const rule of rules) {
        for (const id of criteriaFromAxeTags(rule.tags)) {
          const row = evidence.get(id);
          if (!row) continue;
          row[bucket].add(key);
          row.methods.add("axe rule");
        }
      }
    };
    mark(page.violations, "failedPages");
    mark(page.passes, "passedPages");
    mark(page.incomplete, "incompletePages");
    mark(page.inapplicable, "inapplicablePages");
  }

  for (const check of input.scripted) {
    const outcome = scriptedOutcome(check);
    if (outcome === "unevaluated") continue;
    for (const id of check.criterionIds) {
      const row = evidence.get(id);
      if (!row) continue;
      row.methods.add("scripted check");
      if (outcome === "inapplicable") row.inapplicablePages.add(check.url);
      else if (outcome === "passed") row.passedPages.add(check.url);
      else row.failedPages.add(check.url);
    }
  }

  for (const finding of input.findings) {
    if (finding.method === "scripted check") continue;
    for (const id of finding.wcagIds) {
      const row = evidence.get(id);
      if (!row) continue;
      row.failedPages.add(pageKey(finding.pageUrl, finding.viewport));
      row.methods.add(finding.method);
    }
  }

  return WCAG_22_AA.map((criterion) => {
    const ev = evidence.get(criterion.id)!;
    const pipelineMethod = PIPELINE_CRITERIA[criterion.id];
    const method: TestMethod = ev.methods.has("scripted check")
      ? "scripted check"
      : ev.methods.has("axe rule")
        ? "axe rule"
        : pipelineMethod ?? "manual";

    if (MEDIA_CRITERIA.has(criterion.id) && !input.hasMedia && ev.failedPages.size === 0 && ev.passedPages.size === 0) {
      return row(criterion, "Not applicable", pipelineMethod ?? method, "No audio or video was present on the tested pages.");
    }

    if (ev.failedPages.size > 0 && ev.passedPages.size > 0) {
      return row(
        criterion,
        "Partially supports",
        method,
        `Failed on ${ev.failedPages.size} page view(s) and passed on ${ev.passedPages.size}.`,
      );
    }
    if (ev.failedPages.size > 0) {
      return row(criterion, "Does not support", method, `Failed on ${ev.failedPages.size} tested page view(s).`);
    }
    if (ev.passedPages.size > 0) {
      return row(criterion, "Supports", method, `Passed on ${ev.passedPages.size} tested page view(s). Automated checks cannot prove full conformance.`);
    }
    if (ev.incompletePages.size > 0) {
      return row(criterion, "Not evaluated", method, "axe marked matching rules incomplete (needs review). A person must decide.");
    }
    if (ev.inapplicablePages.size > 0) {
      const remarks = ev.methods.has("scripted check") && !ev.methods.has("axe rule")
        ? "The scripted check found that the criterion did not apply on the tested pages."
        : "Matching axe rules were inapplicable on the tested pages.";
      return row(criterion, "Not applicable", method, remarks);
    }
    if (!pipelineMethod) {
      return row(criterion, "Not evaluated", "manual", "This pipeline cannot test the criterion. Manual review is required.");
    }
    return row(criterion, "Not evaluated", pipelineMethod, "The criterion is in scope for this pipeline, but no applicable check ran on the tested pages.");
  });
}

function row(
  criterion: (typeof WCAG_22_AA)[number],
  conformance: ConformanceRow["conformance"],
  method: TestMethod,
  remarks: string,
): ConformanceRow {
  return {
    criterionId: criterion.id,
    name: criterion.name,
    level: criterion.level,
    principle: criterion.principle,
    conformance,
    method,
    remarks,
    standards: standardRefs(criterion.id),
  };
}

export function evaluatedCriterionCount(rows: readonly ConformanceRow[]): number {
  return rows.filter((r) => r.conformance !== "Not evaluated").length;
}
