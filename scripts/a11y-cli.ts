// Headless accessibility audit: npm run a11y -- https://example.com
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadLocalEnv } from "./env.ts";

loadLocalEnv();

const url = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
if (!url) {
  console.error("Usage: npm run a11y -- <url>");
  process.exit(1);
}

const { runAccessibilityAudit } = await import("../lib/a11y/audit.ts");
const { report, html } = await runAccessibilityAudit(url);

const dir = path.join(process.cwd(), ".data", "a11y");
await mkdir(dir, { recursive: true });
const stamp = report.generatedAt.replace(/[:.]/g, "-");
const jsonPath = path.join(dir, `${stamp}.json`);
const htmlPath = path.join(dir, `${stamp}.html`);
await writeFile(jsonPath, JSON.stringify(report, null, 2));
await writeFile(htmlPath, html);

console.log(`${report.specVersion}`);
console.log(`AIUL index ${report.scores.aiul.value} (${report.scores.aiul.grade})`);
console.log(`Lighthouse-style ${report.scores.lighthouseStyle.value}`);
console.log(`axe-Monitor-style ${report.scores.axeMonitorStyle.value}%`);
console.log(
  `Raw axe: ${report.scores.rawAxe.violations} violations, ${report.scores.rawAxe.incomplete} needs review, ${report.scores.rawAxe.passes} passes`,
);
console.log(report.scores.coverage.line);
console.log(report.statementCheck.summary);
console.log(`JSON ${jsonPath}`);
console.log(`HTML ${htmlPath}`);
