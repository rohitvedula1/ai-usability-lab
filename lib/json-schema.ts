// JSON Schema for Gemini's responseJsonSchema. Zod's draft-07 output is close
// to what the API accepts; a few wrapper keywords are removed. If conversion
// fails, the caller sends JSON mode without a schema.
import { toJSONSchema, type ZodType } from "zod";

export function geminiResponseSchema(schema: ZodType): Record<string, unknown> | null {
  try {
    const raw = toJSONSchema(schema, { target: "draft-07" });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const json = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    stripUnsupported(json);
    return json;
  } catch {
    return null;
  }
}

function stripUnsupported(node: unknown) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) stripUnsupported(item);
    return;
  }
  const record = node as Record<string, unknown>;
  delete record.$schema;
  delete record.$id;
  for (const value of Object.values(record)) stripUnsupported(value);
}
