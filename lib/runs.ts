// Run store. The live copy is in memory. A JSON file per run is written so a
// process restart can still serve finished reports and their screenshots.
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { RunRecord, Step } from "./schemas.ts";

export const DATA_DIR = process.env.DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "runs");

const g = globalThis as unknown as {
  __runs?: Map<string, RunRecord>;
  __hydrated?: Promise<void>;
  __persist?: Map<string, Promise<void>>;
  __ownedRuns?: Set<string>;
};
const runs = (g.__runs ??= new Map<string, RunRecord>());
const persistChains = (g.__persist ??= new Map<string, Promise<void>>());
const ownedRuns = (g.__ownedRuns ??= new Set<string>());

const TERMINAL: Step[] = ["completed", "blocked", "failed"];

export function newRunId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export function runDir(id: string): string {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("bad run id");
  return path.join(DATA_DIR, id);
}

async function writeAtomic(file: string, data: string | Buffer) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

function schedulePersist(rec: RunRecord) {
  const json = JSON.stringify(rec, null, 2);
  const prev = persistChains.get(rec.id) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      const dir = runDir(rec.id);
      await mkdir(dir, { recursive: true });
      await writeAtomic(path.join(dir, "run.json"), json);
      if (rec.report) await writeAtomic(path.join(dir, "report.json"), JSON.stringify(rec.report, null, 2));
    })
    .catch((error) => console.error(`[run ${rec.id}] persist`, error));
  persistChains.set(rec.id, next);
}

export async function ensureHydrated(): Promise<void> {
  if (!g.__hydrated) g.__hydrated = hydrate();
  return g.__hydrated;
}

async function hydrate() {
  let names: string[] = [];
  try {
    names = await readdir(DATA_DIR);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^[a-f0-9]{16}$/.test(name) || runs.has(name)) continue;
    try {
      const raw = await readFile(path.join(DATA_DIR, name, "run.json"), "utf8");
      const rec = JSON.parse(raw) as RunRecord;
      if (rec.id !== name) continue;
      if (!TERMINAL.includes(rec.step)) {
        rec.error = "This run was interrupted before it finished. Start a new test to try again.";
        rec.step = "failed";
        rec.stepLog.push({ step: "failed", at: Date.now(), note: rec.error });
        runs.set(rec.id, rec);
        schedulePersist(rec);
        continue;
      }
      runs.set(rec.id, rec);
    } catch {
      /* skip a corrupt directory */
    }
  }
}

export function createRun(url: string): RunRecord {
  const id = newRunId();
  const rec: RunRecord = {
    id,
    url,
    step: "queued",
    stepLog: [{ step: "queued", at: Date.now() }],
    startedAt: Date.now(),
  };
  ownedRuns.add(id);
  runs.set(id, rec);
  schedulePersist(rec);
  return rec;
}

/** Memory for a run this process is still executing. Otherwise read the file, so a CLI report shows up without a restart. */
export async function loadRun(id: string): Promise<RunRecord | undefined> {
  if (!/^[a-f0-9]{16}$/.test(id)) return undefined;
  await ensureHydrated();
  const mem = runs.get(id);
  if (mem && ownedRuns.has(id) && !TERMINAL.includes(mem.step)) return mem;
  try {
    const raw = await readFile(path.join(DATA_DIR, id, "run.json"), "utf8");
    const rec = JSON.parse(raw) as RunRecord;
    if (rec.id !== id) return mem;
    if (mem && ownedRuns.has(id) && !TERMINAL.includes(mem.step)) return mem;
    runs.set(id, rec);
    return rec;
  } catch {
    return mem;
  }
}

export function getRun(id: string): RunRecord | undefined {
  return runs.get(id);
}

export function activeRunCount(): number {
  let n = 0;
  for (const rec of runs.values()) if (!TERMINAL.includes(rec.step)) n++;
  return n;
}

export function setStep(rec: RunRecord, step: Step, note?: string) {
  rec.step = step;
  rec.stepDetail = note;
  rec.stepLog.push({ step, at: Date.now(), note });
  schedulePersist(rec);
}

export function setStepDetail(rec: RunRecord, note: string) {
  rec.stepDetail = note;
  schedulePersist(rec);
}

export async function saveFile(id: string, name: string, data: Buffer | string) {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error("bad file name");
  const dir = runDir(id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), data);
}

export async function flushRun(id: string) {
  const pending = persistChains.get(id);
  if (pending) await pending;
}
