import { NextResponse } from "next/server";
import { getRun } from "@/lib/runs.ts";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rec = getRun(id);
  if (!rec) return NextResponse.json({ error: "Run not found (runs are kept in memory until the server restarts)." }, { status: 404 });
  return NextResponse.json(rec, { headers: { "Cache-Control": "no-store" } });
}
