"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SEVERITY_SCALE, type Report, type RunRecord, type Step } from "@/lib/schemas.ts";

const STEPS: { step: Step; label: string }[] = [
  { step: "preflight", label: "Checking the address is a public website" },
  { step: "loading_site", label: "Opening the site in a desktop browser" },
  { step: "discovering", label: "Choosing 2–3 personas and their tasks" },
  { step: "running_journeys", label: "Carrying out each task in the browser" },
  { step: "evaluating", label: "Writing findings from the journey evidence" },
];

const STATUS_LABEL: Record<string, string> = {
  completed: "Completed",
  partial: "Partial",
  failed: "Failed",
  blocked: "Blocked",
  stopped_at_boundary: "Stopped at boundary",
  not_attempted: "Not attempted",
};

function shotUrl(runId: string, file: string) {
  return `/api/runs/${runId}/shots/${file}`;
}

export default function Home({ initialRunId }: { initialRunId?: string }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [runId, setRunId] = useState<string | null>(initialRunId ?? null);
  const [rec, setRec] = useState<RunRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const reportHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (initialRunId) {
      setRunId(initialRunId);
      return;
    }
    const id = new URLSearchParams(window.location.search).get("run");
    if (id) setRunId(id);
  }, [initialRunId]);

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
      router.push(`/runs/${data.id}`);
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
      <p className="muted">
        Paste a public website address. A desktop browser carries out a few realistic tasks and, in about five minutes, returns a usability report backed by screenshots. It stops before payment or personal details. For an accessibility report, open <a href="/a11y">/a11y</a>.
      </p>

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

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {rec && rec.step !== "completed" && (
        <section aria-labelledby="progress-h">
          <h2 id="progress-h">Testing {rec.url}</h2>
          <ol className="progress" aria-live="polite">
            {STEPS.map((s) => {
              const idx = STEPS.findIndex((x) => x.step === rec.step);
              const mine = STEPS.findIndex((x) => x.step === s.step);
              const state =
                rec.step === "failed" || rec.step === "blocked"
                  ? rec.stepLog.some((l) => l.step === s.step)
                    ? "done"
                    : "todo"
                  : mine < idx
                    ? "done"
                    : mine === idx
                      ? "active"
                      : "todo";
              return (
                <li key={s.step} data-state={state}>
                  {s.label}
                </li>
              );
            })}
          </ol>
          {running && (
            <p className="muted">
              Running for {elapsed}s.{rec.stepDetail ? ` ${rec.stepDetail}` : ""}
            </p>
          )}
          {(rec.step === "failed" || rec.step === "blocked") && (
            <p className="error" role="alert">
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
  return <span className={`pill sev-${Math.min(5, Math.max(1, Math.round(value)))}`}>Severity {value}</span>;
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
      <button type="button" aria-pressed={vote === "up"} onClick={() => choose("up")}>
        👍 Yes
      </button>
      <button type="button" aria-pressed={vote === "down"} onClick={() => choose("down")}>
        👎 No
      </button>
    </div>
  );
}

function ReportView({
  runId,
  report,
  headingRef,
}: {
  runId: string;
  report: Report;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const shot = (id: string | null | undefined) => (id ? report.screenshots.find((s) => s.id === id) : undefined);
  const persona = (id: string) => report.personas.find((p) => p.id === id);
  const useCase = (id: string) => report.useCases.find((u) => u.id === id);

  const downloadFeedback = () => {
    const votes = report.findings.map((f) => ({
      id: f.id,
      title: f.title,
      severity: f.severity,
      vote: localStorage.getItem(`feedback:${runId}:${f.id}`),
    }));
    const blob = new Blob([JSON.stringify({ site: report.finalUrl, runId, votes }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `feedback-${runId}.json`;
    a.click();
  };

  const personaIds = report.personas.map((p) => p.id);
  const unassigned = report.useCases.filter((u) => !personaIds.includes(u.persona_id));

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
          {report.score.applicable ? (
            <div className="score">
              {report.score.value.toFixed(1)}
              <span className="muted" style={{ fontSize: "1.2rem" }}>
                {" "}
                / 5
              </span>
            </div>
          ) : (
            <div className="score" style={{ fontSize: "1.6rem" }}>
              Not scored
            </div>
          )}
          <span className={`pill sev-${report.score.applicable ? Math.round(report.score.value) : 2}`}>{report.score.band}</span>
        </div>
        <div style={{ flex: "1 1 360px" }}>
          <p>
            <strong>Overall usability score.</strong> Higher means more severe problems.
          </p>
          <ol className="scale">
            {SEVERITY_SCALE.map((item) => (
              <li key={item.level}>
                <strong>{item.level}.</strong> {item.label}
              </li>
            ))}
          </ol>
          <p className="muted">How this run was scored: {report.score.explanation}</p>
        </div>
      </section>

      <h2>Product summary</h2>
      <div className="card">
        <p>{report.product.value_proposition}</p>
        <dl className="kv">
          <dt>Category</dt>
          <dd>{report.product.category}</dd>
          <dt>Likely business model</dt>
          <dd>{report.product.likely_business_model}</dd>
          <dt>Core flows</dt>
          <dd>{report.product.core_flows.join(" · ") || "Not established"}</dd>
          {report.product.unknowns.length > 0 && (
            <>
              <dt>Unknowns</dt>
              <dd>{report.product.unknowns.join(" · ")}</dd>
            </>
          )}
        </dl>
      </div>

      <h2>Personas and the tasks we ran</h2>
      <p className="muted">Each persona is a scenario inferred from the site, with the evidence and the assumptions kept separate. Tasks were attempted in the browser.</p>
      {report.personas.length === 0 && <p>No personas were inferred for this run.</p>}
      {report.personas.map((p) => (
        <section className="card" key={p.id} aria-labelledby={`${p.id}-h`} style={{ marginBottom: 14 }}>
          <h3 id={`${p.id}-h`}>
            {p.label.toLowerCase().startsWith(p.name.toLowerCase()) ? p.label : `${p.name}: ${p.label}`}
          </h3>
          <p className="muted">Confidence: {p.confidence}</p>
          <p>{p.context}</p>
          <p>
            <strong>Goal:</strong> {p.primary_goal}
          </p>
          {p.evidence.length > 0 && (
            <>
              <strong>Evidence on the site</strong>
              <ul className="tight">
                {p.evidence.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </>
          )}
          <strong>Assumptions</strong>
          <ul className="tight">
            {p.assumptions.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
          <UseCaseList useCases={report.useCases.filter((u) => u.persona_id === p.id)} runId={runId} shot={shot} />
        </section>
      ))}
      {unassigned.length > 0 && (
        <section className="card">
          <h3>Tasks not tied to a persona</h3>
          <UseCaseList useCases={unassigned} runId={runId} shot={shot} />
        </section>
      )}

      <h2>Usability strengths</h2>
      {report.strengths.length === 0 && <p>No strengths were recorded for this run.</p>}
      <div className="grid">
        {report.strengths.map((s, i) => (
          <div className="card" key={i}>
            <h3>{s.title}</h3>
            <p>{s.detail}</p>
            {s.screenshot_id && <p className="muted">Evidence: screenshot {s.screenshot_id}</p>}
          </div>
        ))}
      </div>

      <h2>Findings</h2>
      {report.findings.length === 0 && <p>No evidence-backed findings were produced for this run.</p>}
      {report.findings.map((f) => {
        const s = shot(f.screenshot_id);
        return (
          <section className="card finding" key={f.id} aria-labelledby={`${f.id}-h`}>
            <div>
              <h3 id={`${f.id}-h`}>
                {f.id}. {f.title}
              </h3>
              <div className="meta">
                <SeverityPill value={f.severity} />
                <span>{f.heuristic}</span>
                <span className="muted">
                  · {f.evidence_type.replace(/_/g, " ")} · confidence {f.confidence}
                </span>
              </div>
              <dl className="kv">
                <dt>Observation</dt>
                <dd>{f.observation}</dd>
                <dt>Why it matters</dt>
                <dd>{f.why_it_matters}</dd>
                <dt>Recommendation</dt>
                <dd>{f.recommendation}</dd>
                <dt>Affects</dt>
                <dd>
                  {persona(f.persona_id)?.name || f.persona_id || "Visitor"}, “{useCase(f.use_case_id)?.title || f.use_case_id}”
                </dd>
                <dt>Page</dt>
                <dd>{f.page_url}</dd>
              </dl>
              <Feedback runId={runId} findingId={f.id} />
            </div>
            {s && (
              <figure className="shot">
                <a href={shotUrl(runId, s.file)} target="_blank" rel="noreferrer">
                  <img src={shotUrl(runId, s.file)} alt={`Screenshot ${s.id}: ${s.label}`} loading="lazy" />
                </a>
                <figcaption>
                  {s.id}: {s.label}
                </figcaption>
              </figure>
            )}
          </section>
        );
      })}

      <h2>Scope and limitations</h2>
      <ul className="tight">
        {report.limitations.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>

      {report.findings.length > 0 && (
        <p style={{ marginTop: 20 }}>
          <button type="button" className="primary" onClick={downloadFeedback}>
            Download my feedback on findings
          </button>
        </p>
      )}

      <footer className="meta">
        Model {report.model} · viewport {report.viewport} · {report.locale} · {report.timezone}
        <br />
        {report.usage.inputTokens.toLocaleString()} input / {report.usage.outputTokens.toLocaleString()} output tokens · est. ${report.usage.estimatedCostUsd.toFixed(3)}. {report.usage.priceNote}
      </footer>
    </article>
  );
}

function UseCaseList({
  useCases,
  runId,
  shot,
}: {
  useCases: Report["useCases"];
  runId: string;
  shot: (id: string | null | undefined) => Report["screenshots"][number] | undefined;
}) {
  if (useCases.length === 0) return <p>No tasks were assigned to this persona.</p>;
  return (
    <div>
      {useCases.map((u) => (
        <article key={u.id} style={{ marginTop: 16 }}>
          <h3>{u.title}</h3>
          <p>
            <span className={`pill status-${u.status}`}>{STATUS_LABEL[u.status] || u.status}</span>
            {u.worstSeverity != null && (
              <span style={{ marginLeft: 8 }}>
                <SeverityPill value={u.worstSeverity} />
              </span>
            )}
          </p>
          <p>{u.scenario}</p>
          <dl className="kv">
            <dt>Success means</dt>
            <dd>{u.success_criteria}</dd>
            <dt>Ended at</dt>
            <dd>{u.visitedUrl || "Not opened"}</dd>
          </dl>
          <p className="muted" style={{ marginTop: 8 }}>
            {u.statusNotes}
          </p>
          {u.steps.length > 0 && (
            <ol className="journey">
              {u.steps.map((step) => {
                const s = shot(step.screenshotId);
                return (
                  <li key={step.index}>
                    <strong>
                      {step.action}: {step.target}
                    </strong>
                    {step.problem && !step.agentIssue && <span className="error-inline"> {step.problem}</span>}
                    {step.agentIssue && <span className="muted"> Test limitation: {step.problem}</span>}
                    <div className="muted">{step.note}</div>
                    {s && (
                      <a href={shotUrl(runId, s.file)} target="_blank" rel="noreferrer">
                        <img className="mini" src={shotUrl(runId, s.file)} alt={`Screenshot ${s.id}: ${s.label}`} loading="lazy" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </article>
      ))}
    </div>
  );
}
