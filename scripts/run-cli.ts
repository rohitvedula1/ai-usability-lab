// Run one study from the terminal: npm run run-cli -- https://example.com
import { createRun } from "../lib/runs.ts";
import { runStudy } from "../lib/pipeline.ts";

const url = process.argv[2];
if (!url) {
  console.error("Usage: npm run run-cli -- <url>");
  process.exit(1);
}
const rec = createRun(url);
const timer = setInterval(() => console.log(`[${Math.round((Date.now() - rec.startedAt) / 1000)}s] ${rec.step}`), 5000);
await runStudy(rec);
clearInterval(timer);
if (!rec.report) {
  console.log(`${rec.step.toUpperCase()}: ${rec.error}`);
  process.exit(rec.step === "blocked" ? 0 : 1);
}
const r = rec.report;
console.log(`\n${r.product.name}: score ${r.score.value} (${r.score.band}) in ${Math.round(r.durationMs / 1000)}s, est. $${r.usage.estimatedCostUsd}`);
for (const u of r.useCases) console.log(`  [${u.status}] ${u.title}`);
for (const f of r.findings) console.log(`  ${f.id} sev ${f.severity} ${f.heuristic}: ${f.title}`);
console.log(`\nFull report: .data/runs/${rec.id}/report.json`);
