"use client";

import { useState } from "react";
import type { AccessibilityReport } from "@/lib/a11y/types.ts";

export default function AccessibilityPage() {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<AccessibilityReport | null>(null);
  const [html, setHtml] = useState<string | null>(null);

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
        body: JSON.stringify({ url }),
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
        Runs axe-core and scripted checks on the homepage, then builds a partial conformance snapshot, recognised scores, and a GOV.UK-style draft statement.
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
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Auditing…" : "Run accessibility audit"}
        </button>
      </form>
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
          {html && (
            <p>
              <a href={`data:text/html;charset=utf-8,${encodeURIComponent(html)}`} download="accessibility-report.html">
                Download HTML report
              </a>
            </p>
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
