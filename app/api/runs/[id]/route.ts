import { NextResponse } from "next/server";
import { ensureHydrated, getRun } from "@/lib/runs.ts";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  await ensureHydrated();
  const rec = getRun(id);
  if (!rec) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  return NextResponse.json(rec, { headers: { "Cache-Control": "no-store" } });
}
