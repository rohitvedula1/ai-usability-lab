import { readFile } from "node:fs/promises";
import path from "node:path";
import { runDir } from "@/lib/runs.ts";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await ctx.params;
  if (!/^[a-f0-9]{16}$/.test(id) || !/^S\d{1,3}\.jpg$/.test(name)) return new Response("Not found", { status: 404 });
  try {
    const data = await readFile(path.join(runDir(id), name));
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
