"use client";

import { useEffect, useRef, useState } from "react";
import type { Report, RunRecord, Step } from "@/lib/schemas.ts";

const STEPS: { step: Step; label: string }[] = [
  { step: "preflight", label: "Checking the address is a public website" },
  { step: "loading_site", label: "Opening the site in a desktop browser" },
  { step: "discovering", label: "Understanding the product, personas and use cases" },
  { step: "visiting_flows", label: "Visiting key pages for each use case" },
  { step: "evaluating", label: "Evaluating usability against Nielsen's heuristics" },
];

const STATUS_LABEL: Record<string, string> = {
  completed: "Completed",
  partial: "Partial",
  failed: "Failed",
  blocked: "Blocked",
  not_attempted: "Not attempted",
};

function shotUrl(runId: string, file: string) {
  return `/api/runs/${runId}/shots/${file}`;
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [rec, setRec] = useState<RunRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const reportHeading = useRef<HTMLHeadingElement>(null);

  // Allow reopening a report via ?run=<id> while the server is up.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("run");
    if (id) setRunId(id);
  }, []);

  useEffect(() => {
    if (!runId) return;
    let stop = false;
    const tick = async () => {
      const res = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
      const data = await res.json();
      if (stop) return;
      if (!res.ok) {
        setError(data.error ?? "Couldn't load this run.");
        return;
      }
      setRec(data);
      if (!["completed", "failed", "blocked"].includes(data.step)) setTimeout(tick, 2000);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [runId]);

  useEffect(() => {
    if (rec?.step === "completed") reportHeading.current?.focus();
  }, [rec?.step]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setRec(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      setRunId(data.id);
      window.history.replaceState(null, "", `?run=${data.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const running = !!rec && !["completed", "failed", "blocked"].includes(rec.step);
  const elapsed = rec ? Math.round(((rec.stepLog.at(-1)?.at ?? Date.now()) - rec.startedAt) / 1000) : 0;

  return (
    <main id="main">
      <h1>AI Usability Lab</h1>
      <p className="muted">Paste a website address. In about 2–3 minutes you get a basic usability report backed by screenshots.</p>

      <form className="run" onSubmit={onSubmit}>
        <label htmlFor="url">Website address</label>
        <input
          id="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          placeholder="https://www.example.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <button className="primary" type="submit" disabled={submitting || running}>
          {running ? "Testing…" : "Run Usability Test"}
        </button>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {rec && rec.step !== "completed" && (
        <section aria-labelledby="progress-h">
          <h2 id="progress-h">Testing {rec.url}</h2>
          <ol className="progress" aria-live="polite">
            {STEPS.map((s) => {
              const idx = STEPS.findIndex((x) => x.step === rec.step);
              const mine = STEPS.findIndex((x) => x.step === s.step);
              const state = rec.step === "failed" || rec.step === "blocked" ? (rec.stepLog.some((l) => l.step === s.step) ? "done" : "todo") : mine < idx ? "done" : mine === idx ? "active" : "todo";
              return (
                <li key={s.step} data-state={state}>
                  {s.label}
                </li>
              );
            })}
          </ol>
          {running && <p className="muted">Running for {elapsed}s.</p>}
          {(rec.step === "failed" || rec.step === "blocked") && (
            <p className="error" role="alert">
              {rec.step === "blocked" ? "This site couldn't be tested. " : ""}
              {rec.error}
            </p>
          )}
        </section>
      )}

      {rec?.step === "completed" && rec.report && <ReportView runId={rec.id} report={rec.report} headingRef={reportHeading} />}
    </main>
  );
}

function SeverityPill({ value }: { value: number }) {
  return <span className={`pill sev-${Math.round(value)}`}>Severity {value}</span>;
}

function Feedback({ runId, findingId }: { runId: string; findingId: string }) {
  const key = `feedback:${runId}:${findingId}`;
  const [vote, setVote] = useState<string | null>(null);
  useEffect(() => setVote(localStorage.getItem(key)), [key]);
  const choose = (v: string) => {
    const next = vote === v ? null : v;
    setVote(next);
    if (next) localStorage.setItem(key, next);
    else localStorage.removeItem(key);
  };
  return (
    <div className="feedback" role="group" aria-label={`Is finding ${findingId} accurate?`}>
      <span className="muted">Accurate and useful?</span>
      <button type="button" aria-pressed={vote === "up"} onClick={() => choose("up")}>👍 Yes</button>
      <button type="button" aria-pressed={vote === "down"} onClick={() => choose("down")}>👎 No</button>
    </div>
  );
}

function ReportView({ runId, report, headingRef }: { runId: string; report: Report; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  const shot = (id: string) => report.screenshots.find((s) => s.id === id);
  const persona = (id: string) => report.personas.find((p) => p.id === id);
  const useCase = (id: string) => report.useCases.find((u) => u.id === id);

  const downloadFeedback = () => {
    const votes = report.findings.map((f) => ({ id: f.id, title: f.title, severity: f.severity, vote: localStorage.getItem(`feedback:${runId}:${f.id}`) }));
    const blob = new Blob([JSON.stringify({ site: report.finalUrl, runId, votes }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `feedback-${runId}.json`;
    a.click();
  };

  return (
    <article aria-labelledby="report-h">
      <h2 id="report-h" ref={headingRef} tabIndex={-1}>
        Usability Report: {report.product.name}
      </h2>
      <p className="muted">
        {report.finalUrl} · {new Date(report.generatedAt).toLocaleString()} · finished in {Math.round(report.durationMs / 1000)}s
      </p>

      <section className="card scorebox" aria-label="Overall usability score">
        <div>
          <div className="score">{report.score.value.toFixed(1)}<span className="muted" style={{ fontSize: "1.2rem" }}> / 5</span></div>
          <span className={`pill sev-${Math.round(report.score.value)}`}>{report.score.band}</span>
        </div>
        <div style={{ flex: "1 1 360px" }}>
          <p><strong>Overall Usability Score</strong>. On this scale, <strong>higher means more severe problems</strong> (1 = minor issues only, 5 = core tasks blocked).</p>
          <p className="muted">How it's calculated: {report.score.explanation}</p>
        </div>
      </section>

      <h2>Product summary</h2>
      <div className="card">
        <p>{report.product.value_proposition}</p>
        <dl className="kv">
          <dt>Category</dt><dd>{report.product.category}</dd>
          <dt>Likely business model</dt><dd>{report.product.likely_business_model}</dd>
          <dt>Core flows</dt><dd>{report.product.core_flows.join(" · ")}</dd>
          {report.product.unknowns.length > 0 && (<><dt>Unknowns</dt><dd>{report.product.unknowns.join(" · ")}</dd></>)}
        </dl>
      </div>

      <h2>Identified personas</h2>
      <p className="muted">Inferred from what's on the site. These are hypotheses, not real research participants.</p>
      <div className="grid">
        {report.personas.map((p) => (
          <div className="card" key={p.id}>
            <h3>{p.label}</h3>
            <p className="muted">Confidence: {p.confidence}</p>
            <p>{p.context}</p>
            <p><strong>Goal:</strong> {p.primary_goal}</p>
            <strong>Evidence on the site</strong>
            <ul className="tight">{p.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
            <strong>Assumptions</strong>
            <ul className="tight">{p.assumptions.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </div>
        ))}
      </div>

      <h2>Use cases tested</h2>
      <div className="grid">
        {report.useCases.map((u) => (
          <div className="card" key={u.id}>
            <h3>{u.title}</h3>
            <p><span className={`pill status-${u.status}`}>{STATUS_LABEL[u.status]}</span> <span className="muted">for {persona(u.persona_id)?.label ?? u.persona_id}</span></p>
            <p>{u.scenario}</p>
            <dl className="kv">
              <dt>Success means</dt><dd>{u.success_criteria}</dd>
              <dt>Page viewed</dt><dd>{u.visitedUrl ?? "None"}</dd>
            </dl>
            <p className="muted" style={{ marginTop: 8 }}>{u.statusNotes}</p>
          </div>
        ))}
      </div>

      <h2>Usability strengths</h2>
      <div className="grid">
        {report.strengths.map((s, i) => (
          <div className="card" key={i}>
            <h3>{s.title}</h3>
            <p>{s.detail}</p>
            {shot(s.screenshot_id) && <p className="muted">Evidence: screenshot {s.screenshot_id}</p>}
          </div>
        ))}
      </div>

      <h2>Top findings</h2>
      {report.findings.length === 0 && <p>No evidence-backed findings were produced for this run.</p>}
      {report.findings.map((f) => {
        const s = shot(f.screenshot_id);
        return (
          <section className="card finding" key={f.id} aria-labelledby={`${f.id}-h`}>
            <div>
              <h3 id={`${f.id}-h`}>{f.id}. {f.title}</h3>
              <div className="meta">
                <SeverityPill value={f.severity} />
                <span>{f.heuristic}</span>
                <span className="muted">· {f.evidence_type.replace(/_/g, " ")} · confidence {f.confidence}</span>
              </div>
              <dl className="kv">
                <dt>Observation</dt><dd>{f.observation}</dd>
                <dt>Why it matters</dt><dd>{f.why_it_matters}</dd>
                <dt>Recommendation</dt><dd>{f.recommendation}</dd>
                <dt>Affects</dt><dd>{persona(f.persona_id)?.label ?? f.persona_id}, “{useCase(f.use_case_id)?.title ?? f.use_case_id}”</dd>
                <dt>Page</dt><dd>{f.page_url}</dd>
              </dl>
              <Feedback runId={runId} findingId={f.id} />
            </div>
            {s && (
              <figure className="shot">
                <a href={shotUrl(runId, s.file)} target="_blank" rel="noreferrer">
                  <img src={shotUrl(runId, s.file)} alt={`Screenshot ${s.id}: ${s.label}`} loading="lazy" />
                </a>
                <figcaption>{s.id}: {s.label}</figcaption>
              </figure>
            )}
          </section>
        );
      })}

      <h2>All screenshots</h2>
      <div className="grid">
        {report.screenshots.map((s) => (
          <figure className="shot" key={s.id}>
            <a href={shotUrl(runId, s.file)} target="_blank" rel="noreferrer">
              <img src={shotUrl(runId, s.file)} alt={`Screenshot ${s.id}: ${s.label}`} loading="lazy" />
            </a>
            <figcaption>{s.id}: {s.label}{s.loadMs !== null ? ` · loaded in ${s.loadMs} ms` : ""}</figcaption>
          </figure>
        ))}
      </div>

      <h2>Scope and limitations</h2>
      <ul className="tight">{report.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>

      <p style={{ marginTop: 20 }}>
        <button type="button" className="primary" onClick={downloadFeedback}>Download my feedback on findings</button>
      </p>

      <footer className="meta">
        Model {report.model} · viewport {report.viewport} · {report.usage.inputTokens.toLocaleString()} input / {report.usage.outputTokens.toLocaleString()} output tokens · est. cost ${report.usage.estimatedCostUsd.toFixed(3)}
      </footer>
    </article>
  );
}
