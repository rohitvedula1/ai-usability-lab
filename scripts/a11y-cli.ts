// Headless accessibility audit: npm run a11y -- https://example.com
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadLocalEnv } from "./env.ts";

loadLocalEnv();

const VALUE_FLAGS = new Set(["--sample-cap", "--baseline", "--retest"]);

function flagValue(args: string[], name: string): string | null {
  const eq = args.find((arg) => arg.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  return null;
}

function positionalUrl(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      if (VALUE_FLAGS.has(arg) && args[i + 1] && !args[i + 1].startsWith("--")) i += 1;
      continue;
    }
    return arg;
  }
  return undefined;
}

const args = process.argv.slice(2);
const url = positionalUrl(args);
if (!url) {
  console.error("Usage: npm run a11y -- <url> [--sample-cap N] [--baseline previous.json] [--skip-ai]");
  process.exit(1);
}

const sampleCapRaw = flagValue(args, "--sample-cap");
const sampleCap = sampleCapRaw == null ? null : Number(sampleCapRaw);
if (sampleCapRaw != null && (!Number.isFinite(sampleCap) || (sampleCap ?? 0) < 1)) {
  console.error("--sample-cap must be a positive integer.");
  process.exit(1);
}
const baselinePath = flagValue(args, "--baseline") || flagValue(args, "--retest");
const skipAi = args.includes("--skip-ai");

const { runAccessibilityAudit } = await import("../lib/a11y/audit.ts");
const { report, html } = await runAccessibilityAudit(url, {
  sampleCap,
  baselinePath,
  skipAi,
});

const dir = path.join(process.cwd(), ".data", "a11y");
await mkdir(dir, { recursive: true });
const stamp = report.generatedAt.replace(/[:.]/g, "-");
const jsonPath = path.join(dir, `${stamp}.json`);
const htmlPath = path.join(dir, `${stamp}.html`);
const earlPath = path.join(dir, `${stamp}.earl.jsonld`);
const wcagEmPath = path.join(dir, `${stamp}.wcag-em.jsonld`);
await writeFile(jsonPath, JSON.stringify(report, null, 2));
await writeFile(htmlPath, html);
await writeFile(earlPath, JSON.stringify(report.earl.jsonld, null, 2));
await writeFile(wcagEmPath, JSON.stringify(report.earl.wcagEm, null, 2));

console.log(`${report.specVersion}`);
console.log(`AIUL index ${report.scores.aiul.value} (${report.scores.aiul.grade})`);
console.log(`Lighthouse-style ${report.scores.lighthouseStyle.value}`);
console.log(`axe-Monitor-style ${report.scores.axeMonitorStyle.value}%`);
console.log(
  `Raw axe: ${report.scores.rawAxe.violations} violations, ${report.scores.rawAxe.incomplete} needs review, ${report.scores.rawAxe.passes} passes`,
);
console.log(report.scores.coverage.line);
console.log(report.sampling.rationale);
for (const page of report.sampling.pages) {
  console.log(`  [${page.category}/${page.role}] ${page.url} — ${page.rationale}`);
}
console.log(`AI judgement: ${report.aiJudgement.status} — ${report.aiJudgement.reason}`);
if (report.retest) console.log(report.retest.summary);
console.log(report.statementCheck.summary);
console.log(`JSON ${jsonPath}`);
console.log(`HTML ${htmlPath}`);
console.log(`EARL ${earlPath}`);
console.log(`WCAG-EM ${wcagEmPath}`);
