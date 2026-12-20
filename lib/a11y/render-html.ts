import type { AccessibilityReport } from "./types.ts";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderAccessibilityHtml(report: AccessibilityReport): string {
  const s = report.scores;
  const findings = report.findings
    .map(
      (f) => `<article class="finding">
  <h3>${esc(f.id)} · ${esc(f.title)}</h3>
  <p>Severity ${f.severity} (axe impact: ${esc(f.axeImpact)}) · ${esc(f.method)} · ${esc(f.ruleId)}</p>
  <p>${esc(f.help)}</p>
  <p>Page: ${esc(f.pageUrl)} · ${esc(f.viewport)}</p>
  <p>Selector: <code>${esc(f.selector || "(none)")}</code></p>
  <p>Who is affected: ${esc(f.affectedUsers)}</p>
  <p>WCAG: ${esc(f.standards.wcag)}</p>
  <p>EN 301 549: ${esc(f.standards.en301549)}</p>
  <p>Section 508: ${esc(f.standards.section508)}</p>
  <p>Fix: ${esc(f.remediation)}</p>
</article>`,
    )
    .join("\n");

  const rows = report.conformance.rows
    .map(
      (r) => `<tr>
  <td>${esc(r.criterionId)}</td>
  <td>${esc(r.name)}</td>
  <td>${esc(r.level)}</td>
  <td>${esc(r.conformance)}</td>
  <td>${esc(r.method)}</td>
  <td>${esc(r.remarks)}</td>
  <td>${esc(r.standards.en301549)}</td>
  <td>${esc(r.standards.section508)}</td>
</tr>`,
    )
    .join("\n");

  const mapping = report.severityMapping
    .map((m) => `<tr><td>${m.aiul}</td><td>${esc(m.aiulLabel)}</td><td>${esc(m.axe)}</td></tr>`)
    .join("\n");

  const reqs = report.statementCheck.requirements
    .map((r) => `<li>${r.met ? "Met" : "Missing"}: ${esc(r.label)} — ${esc(r.evidence)}</li>`)
    .join("\n");

  const sampleRows = report.sampling.pages
    .map(
      (p) => `<tr>
  <td>${esc(p.url)}</td>
  <td>${esc(p.category)}</td>
  <td>${esc(p.role)}</td>
  <td>${esc(p.rationale)}</td>
</tr>`,
    )
    .join("\n");

  const scriptedRows = (report.scripted ?? [])
    .map(
      (c) => `<tr>
  <td>${esc(c.id)}</td>
  <td>${esc(c.criterionIds.join(", "))}</td>
  <td>${esc(c.outcome ?? (c.passed ? "passed" : "failed"))}</td>
  <td>${esc(c.url)}</td>
  <td>${esc(c.detail)}</td>
</tr>`,
    )
    .join("\n");

  const retest = report.retest
    ? `<h2>Retest and fix verification</h2>
  <p>${esc(report.retest.summary)}</p>
  <p>Closed: ${report.retest.closed.length} · Open: ${report.retest.open.length} · New: ${report.retest.newFindings.length}</p>
  <h3>Closed</h3>
  <ul>${report.retest.closed.map((f) => `<li>${esc(f.ruleId)} · ${esc(f.pageUrl)} · ${esc(f.selector || "(none)")}</li>`).join("") || "<li>None</li>"}</ul>
  <h3>Open</h3>
  <ul>${report.retest.open.map((f) => `<li>${esc(f.ruleId)} · ${esc(f.pageUrl)} · ${esc(f.selector || "(none)")}</li>`).join("") || "<li>None</li>"}</ul>
  <h3>New</h3>
  <ul>${report.retest.newFindings.map((f) => `<li>${esc(f.ruleId)} · ${esc(f.pageUrl)} · ${esc(f.selector || "(none)")}</li>`).join("") || "<li>None</li>"}</ul>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Accessibility report · ${esc(report.targetUrl)}</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 1100px; margin: 24px auto; padding: 0 16px; color: #1b1b1f; }
    table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
    th, td { border: 1px solid #dcdcd6; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f3f3ef; }
    .scores { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
    .card { border: 1px solid #dcdcd6; border-radius: 10px; padding: 12px 14px; }
    .finding { border-top: 1px solid #dcdcd6; padding: 12px 0; }
    pre { white-space: pre-wrap; background: #f7f7f5; padding: 12px; border-radius: 8px; }
    .muted { color: #55565e; }
  </style>
</head>
<body>
  <h1>Accessibility report</h1>
  <p class="muted">${esc(report.targetUrl)} · ${esc(report.generatedAt)} · WCAG ${esc(report.wcagVersion)} A/AA · axe-core ${esc(report.axeVersion)}</p>
  <p><strong>${esc(report.specVersion)}</strong></p>

  <h2>Scores</h2>
  <div class="scores">
    <div class="card"><strong>AIUL Accessibility Index</strong><div>${s.aiul.value} (${esc(s.aiul.grade)})</div><p class="muted">${esc(s.aiul.band)}</p></div>
    <div class="card"><strong>Lighthouse-style</strong><div>${s.lighthouseStyle.value} / 100</div></div>
    <div class="card"><strong>axe-Monitor-style</strong><div>${s.axeMonitorStyle.value}%</div></div>
    <div class="card"><strong>Raw axe</strong><div>${s.rawAxe.violations} violations · ${s.rawAxe.incomplete} needs review · ${s.rawAxe.passes} passes</div></div>
  </div>
  <p>${esc(s.coverage.line)}</p>
  <p class="muted">${esc(s.aiul.explanation)}</p>
  <p class="muted">${esc(s.lighthouseStyle.explanation)}</p>
  <p class="muted">${esc(s.axeMonitorStyle.explanation)}</p>

  <h2>WCAG-EM sample</h2>
  <p>${esc(report.sampling.rationale)}</p>
  <p class="muted">${esc(report.sampling.method)}</p>
  <table>
    <thead><tr><th>URL</th><th>Category</th><th>Role</th><th>Rationale</th></tr></thead>
    <tbody>${sampleRows}</tbody>
  </table>

  <h2>AI judgement</h2>
  <p>${esc(report.aiJudgement.status)} — ${esc(report.aiJudgement.reason)}</p>

  ${retest}

  <h2>Severity mapping</h2>
  <table>
    <thead><tr><th>AIUL severity</th><th>Label</th><th>axe impact</th></tr></thead>
    <tbody>${mapping}</tbody>
  </table>

  <h2>${esc(report.conformance.label)}</h2>
  <p>${esc(report.conformance.disclaimer)}</p>
  <table>
    <thead><tr><th>Criterion</th><th>Name</th><th>Level</th><th>Conformance</th><th>Method</th><th>Remarks</th><th>EN 301 549</th><th>Section 508</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <h2>Scripted checks</h2>
  <table>
    <thead><tr><th>Check</th><th>Criteria</th><th>Outcome</th><th>URL</th><th>Detail</th></tr></thead>
    <tbody>${scriptedRows || "<tr><td colspan=5>No scripted checks ran.</td></tr>"}</tbody>
  </table>

  <h2>Findings</h2>
  ${findings || "<p>No confirmed findings.</p>"}

  <h2>Accessibility statement check</h2>
  <p>${esc(report.statementCheck.summary)}</p>
  <ul>${reqs}</ul>

  <h2>Draft accessibility statement (GOV.UK model format)</h2>
  <pre>${esc(report.draftStatement)}</pre>

  <h2>Limitations</h2>
  <ul>${report.limitations.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
</body>
</html>`;
}
