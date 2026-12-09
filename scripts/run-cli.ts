// Headless audit: npm run audit -- https://example.com
import { loadLocalEnv } from "./env.ts";

loadLocalEnv();

const url = process.argv[2];
if (!url) {
  console.error("Usage: npm run audit -- <url>");
  process.exit(1);
}

const { ensureHydrated, createRun } = await import("../lib/runs.ts");
const { runStudy } = await import("../lib/pipeline.ts");

await ensureHydrated();
const rec = createRun(url);
const timer = setInterval(() => {
  const detail = rec.stepDetail ? ` — ${rec.stepDetail}` : "";
  console.log(`[${Math.round((Date.now() - rec.startedAt) / 1000)}s] ${rec.step}${detail}`);
}, 5000);

await runStudy(rec);
clearInterval(timer);

if (!rec.report) {
  console.log(`${rec.step.toUpperCase()}: ${rec.error}`);
  process.exit(rec.step === "blocked" ? 0 : 1);
}

const report = rec.report;
const score = report.score.applicable ? `${report.score.value} (${report.score.band})` : "not scored";
console.log(`\n${report.product.name}: ${score} in ${Math.round(report.durationMs / 1000)}s`);
console.log(`Tokens in ${report.usage.inputTokens} / out ${report.usage.outputTokens} · est. $${report.usage.estimatedCostUsd} · ${report.usage.priceNote}`);
for (const persona of report.personas) console.log(`\nPersona ${persona.name}: ${persona.context}`);
for (const useCase of report.useCases) {
  const severity = useCase.worstSeverity == null ? "n/a" : `severity ${useCase.worstSeverity}`;
  console.log(`  [${useCase.status}] ${useCase.title} (${severity}, ${useCase.steps.length} steps)`);
  console.log(`    ${useCase.statusNotes}`);
}
for (const finding of report.findings) console.log(`  ${finding.id} sev ${finding.severity}: ${finding.title}`);
console.log(`\nFull report: .data/runs/${rec.id}/report.json`);
