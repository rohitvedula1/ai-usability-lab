import { NextResponse } from "next/server";
import { runAccessibilityAudit } from "@/lib/a11y/audit.ts";
import { isAccessibilityReport } from "@/lib/a11y/retest.ts";
import type { AccessibilityReport } from "@/lib/a11y/types.ts";
import { parseTargetUrl, UnsafeUrlError } from "@/lib/safety.ts";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  let body: { url?: unknown; sampleCap?: unknown; baseline?: unknown; skipAi?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON like {\"url\": \"https://example.com\"}." }, { status: 400 });
  }
  if (typeof body.url !== "string" || !body.url.trim()) {
    return NextResponse.json({ error: "Please paste a website address." }, { status: 400 });
  }
  try {
    parseTargetUrl(body.url);
  } catch (e) {
    if (e instanceof UnsafeUrlError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  let sampleCap: number | null = null;
  if (body.sampleCap != null && body.sampleCap !== "") {
    const n = Number(body.sampleCap);
    if (!Number.isFinite(n) || n < 1) {
      return NextResponse.json({ error: "sampleCap must be a positive integer." }, { status: 400 });
    }
    sampleCap = Math.floor(n);
  }
  let baseline: AccessibilityReport | null = null;
  if (body.baseline != null) {
    if (!isAccessibilityReport(body.baseline)) {
      return NextResponse.json({ error: "baseline must be a previous accessibility report JSON." }, { status: 400 });
    }
    baseline = body.baseline;
  }
  try {
    const { report, html } = await runAccessibilityAudit(body.url.trim(), {
      sampleCap,
      baseline,
      skipAi: body.skipAi === true,
    });
    return NextResponse.json({
      report,
      html,
      earl: report.earl.jsonld,
      wcagEm: report.earl.wcagEm,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "The accessibility audit failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
