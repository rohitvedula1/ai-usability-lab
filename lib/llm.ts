// Claude-first provider layer. Everything model-related goes through
// `LLMProvider` so the model (or provider) can be swapped without touching
// the pipeline.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export interface ImageInput {
  id: string;
  caption: string;
  jpeg: Buffer;
}

export interface StructuredCall<T extends z.ZodType> {
  step: string;
  system: string;
  text: string;
  images?: ImageInput[];
  schema: T;
  maxTokens?: number;
}

export interface CallUsage {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface LLMProvider {
  model: string;
  structured<T extends z.ZodType>(call: StructuredCall<T>): Promise<{ data: z.infer<T>; usage: CallUsage }>;
}

export class ModelRefusalError extends Error {}

// $ per million tokens, used only for the cost estimate shown in the report.
const PRICES: Record<string, { in: number; out: number }> = {
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
};

export function estimateCost(model: string, input: number, output: number): number {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  return (input * p.in + output * p.out) / 1_000_000;
}

export class ClaudeProvider implements LLMProvider {
  private client = new Anthropic();
  constructor(public model = process.env.CLAUDE_MODEL || "claude-sonnet-5-5") {}

  async structured<T extends z.ZodType>(call: StructuredCall<T>) {
    const started = Date.now();
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    for (const img of call.images ?? []) {
      content.push({ type: "text", text: `Screenshot ${img.id}: ${img.caption}` });
      content.push({
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: img.jpeg.toString("base64") },
      });
    }
    content.push({ type: "text", text: call.text });

    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: call.maxTokens ?? 16_000,
      system: call.system,
      output_config: { effort: "medium", format: betaZodOutputFormat(call.schema) },
      // Server-side refusal fallback: if the model declines, the API retries on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") {
      throw new ModelRefusalError(`The model declined the ${call.step} step.`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error(`The ${call.step} step ran out of output tokens.`);
    }
    const data = response.parsed_output;
    if (data == null) throw new Error(`The ${call.step} step returned output that didn't match the schema.`);

    return {
      data: data as z.infer<T>,
      usage: {
        step: call.step,
        model: response.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        latencyMs: Date.now() - started,
      },
    };
  }
}
