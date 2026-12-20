"use client";

import { useState } from "react";
import type { AccessibilityReport } from "@/lib/a11y/types.ts";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/ld+json" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(href);
}

export default function AccessibilityPage() {
  const [url, setUrl] = useState("");
  const [sampleCap, setSampleCap] = useState("");
  const [baseline, setBaseline] = useState<AccessibilityReport | null>(null);
  const [baselineName, setBaselineName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<AccessibilityReport | null>(null);
  const [html, setHtml] = useState<string | null>(null);

  async function onBaseline(file: File | undefined) {
    setBaseline(null);
    setBaselineName(null);
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as AccessibilityReport;
      if (!parsed || !Array.isArray(parsed.findings)) throw new Error("That file is not an accessibility report JSON.");
      setBaseline(parsed);
      setBaselineName(file.name);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setReport(null);
    setHtml(null);
    setBusy(true);
    try {
      const res = await fetch("/api/a11y", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          sampleCap: sampleCap.trim() ? Number(sampleCap) : undefined,
          baseline: baseline ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "The accessibility audit failed.");
      setReport(data.report);
      setHtml(data.html);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main">
      <h1>Accessibility report</h1>
      <p className="muted">
        WCAG-EM sampling, axe-core, scripted checks, optional AI judgement, EARL JSON-LD export, and retest against a previous report.
      </p>
      <form className="run" onSubmit={onSubmit}>
        <label htmlFor="a11y-url">Website address</label>
        <input
          id="a11y-url"
          type="text"
          inputMode="url"
          placeholder="https://www.example.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <label htmlFor="a11y-cap">Sample cap</label>
        <input
          id="a11y-cap"
          type="number"
          min={1}
          placeholder="Sample cap (optional)"
          value={sampleCap}
          onChange={(e) => setSampleCap(e.target.value)}
          style={{ flex: "0 1 180px" }}
        />
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Auditing…" : baseline ? "Run retest" : "Run accessibility audit"}
        </button>
      </form>
      <p>
        <label htmlFor="a11y-baseline">Previous report JSON for retest</label>
        <input
          id="a11y-baseline"
          type="file"
          accept="application/json,.json"
          onChange={(e) => onBaseline(e.target.files?.[0])}
        />
        {baselineName && <span className="muted"> Loaded {baselineName}.</span>}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <article>
          <h2>
            {report.specVersion}: {report.scores.aiul.value} ({report.scores.aiul.grade})
          </h2>
          <p>
            Lighthouse-style {report.scores.lighthouseStyle.value} · axe-Monitor-style {report.scores.axeMonitorStyle.value}% ·{" "}
            {report.scores.coverage.line}
          </p>
          <p>
            Raw axe: {report.scores.rawAxe.violations} violations, {report.scores.rawAxe.incomplete} needs review,{" "}
            {report.scores.rawAxe.passes} passes
          </p>
          <p>{report.statementCheck.summary}</p>
          <p>
            AI judgement: {report.aiJudgement.status}. {report.aiJudgement.reason}
          </p>
          {report.retest && <p>{report.retest.summary}</p>}
          <p>
            {html && (
              <a href={`data:text/html;charset=utf-8,${encodeURIComponent(html)}`} download="accessibility-report.html">
                Download HTML report
              </a>
            )}{" "}
            <button type="button" onClick={() => downloadJson("accessibility-earl.jsonld", report.earl.jsonld)}>
              Download EARL JSON-LD
            </button>{" "}
            <button type="button" onClick={() => downloadJson("accessibility-wcag-em.jsonld", report.earl.wcagEm)}>
              Download WCAG-EM JSON-LD
            </button>{" "}
            <button type="button" onClick={() => downloadJson("accessibility-report.json", report)}>
              Download report JSON
            </button>
          </p>
          <h3>WCAG-EM sample</h3>
          <p>{report.sampling.rationale}</p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Category</th>
                  <th>Role</th>
                  <th>Rationale</th>
                </tr>
              </thead>
              <tbody>
                {report.sampling.pages.map((page) => (
                  <tr key={`${page.category}-${page.url}`}>
                    <td>{page.url}</td>
                    <td>{page.category}</td>
                    <td>{page.role}</td>
                    <td>{page.rationale}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.retest && (
            <>
              <h3>Retest</h3>
              <p>
                Closed {report.retest.closed.length} · Open {report.retest.open.length} · New {report.retest.newFindings.length}
                {report.retest.scoreDelta != null ? ` · score delta ${report.retest.scoreDelta}` : ""}
              </p>
            </>
          )}
          <h3>{report.conformance.label}</h3>
          <p>{report.conformance.disclaimer}</p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Criterion</th>
                  <th>Conformance</th>
                  <th>Method</th>
                </tr>
              </thead>
              <tbody>
                {report.conformance.rows.map((row) => (
                  <tr key={row.criterionId}>
                    <td>
                      {row.criterionId} {row.name}
                    </td>
                    <td>{row.conformance}</td>
                    <td>{row.method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Severity mapping</h3>
          <table>
            <thead>
              <tr>
                <th>AIUL severity</th>
                <th>Label</th>
                <th>axe impact</th>
              </tr>
            </thead>
            <tbody>
              {report.severityMapping.map((row) => (
                <tr key={row.aiul}>
                  <td>{row.aiul}</td>
                  <td>{row.aiulLabel}</td>
                  <td>{row.axe}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Findings</h3>
          <p className="muted">The same rule on desktop and mobile is listed once. Raw axe counts still include every page view.</p>
          {report.findings.length === 0 && <p>No confirmed findings.</p>}
          {report.findings.map((finding) => (
            <section className="card" key={finding.id} style={{ marginBottom: 12 }}>
              <h3>
                {finding.id} · {finding.title}
              </h3>
              <p>
                Severity {finding.severity} · axe {finding.axeImpact}
                {finding.wcagIds.length ? ` · WCAG ${finding.wcagIds.join(", ")}` : " · best practice"}
              </p>
              <p>{finding.standards.wcag}</p>
              <p>{finding.standards.en301549}</p>
              <p>{finding.standards.section508}</p>
            </section>
          ))}
          <h3>Draft accessibility statement (GOV.UK model format)</h3>
          <pre style={{ whiteSpace: "pre-wrap" }}>{report.draftStatement}</pre>
        </article>
      )}
    </main>
  );
}
