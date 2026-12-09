// Phase 0 run store: in memory, with screenshots and the final report on local disk.
// (Phase 1 replaces this with Postgres + object storage.)
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { RunRecord, Step } from "./schemas.ts";

export const DATA_DIR = process.env.DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "runs");

const g = globalThis as unknown as { __runs?: Map<string, RunRecord> };
const runs = (g.__runs ??= new Map<string, RunRecord>());

export function newRunId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export function createRun(url: string): RunRecord {
  const id = newRunId();
  const rec: RunRecord = { id, url, step: "queued", stepLog: [{ step: "queued", at: Date.now() }], startedAt: Date.now() };
  runs.set(id, rec);
  return rec;
}

export function getRun(id: string): RunRecord | undefined {
  return runs.get(id);
}

export function activeRunCount(): number {
  let n = 0;
  for (const r of runs.values()) if (!["completed", "blocked", "failed"].includes(r.step)) n++;
  return n;
}

export function setStep(rec: RunRecord, step: Step, note?: string) {
  rec.step = step;
  rec.stepLog.push({ step, at: Date.now(), note });
}

export function runDir(id: string): string {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("bad run id");
  return path.join(DATA_DIR, id);
}

export async function saveFile(id: string, name: string, data: Buffer | string) {
  const dir = runDir(id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), data);
}
