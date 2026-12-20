import { NextResponse } from "next/server";
import { activeRunCount, createRun, ensureHydrated } from "@/lib/runs.ts";
import { runStudy } from "@/lib/pipeline.ts";
import { parseTargetUrl, UnsafeUrlError } from "@/lib/safety.ts";

export const runtime = "nodejs";
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_RUNS || 3);

export async function POST(req: Request) {
  let body: { url?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON like {\"url\": \"https://example.com\"}." }, { status: 400 });
  }
  if (typeof body.url !== "string" || !body.url.trim()) {
    return NextResponse.json({ error: "Please paste a website address." }, { status: 400 });
  }
  try {
    parseTargetUrl(body.url); // fast syntax check; DNS check happens inside the run
  } catch (e) {
    if (e instanceof UnsafeUrlError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  await ensureHydrated();
  if (activeRunCount() >= MAX_CONCURRENT) {
    return NextResponse.json({ error: "Too many tests are running right now. Try again in a minute." }, { status: 429 });
  }
  const rec = createRun(body.url.trim());
  void runStudy(rec); // runs in the background inside this Node process
  return NextResponse.json({ id: rec.id }, { status: 202 });
}
