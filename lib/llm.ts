// Provider layer. Gemini Flash is the default. Anthropic is optional.
// Journey calls should use the cheap model; findings can use a stronger one.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { TokenBudget, TokenBudgetError } from "./config.ts";
import { geminiResponseSchema } from "./json-schema.ts";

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
  budget?: TokenBudget;
  /** Wall-clock deadline for the whole audit. Retries stop before this. */
  deadline?: number;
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

// List prices in USD per million tokens. Free-tier Gemini spend is $0; the
// report still shows the list price so a run can be compared later.
// gemini-3.8-flash rates are the December 2026 promotional list price.
const PRICES: Record<string, { in: number; out: number }> = {
  "gemini-3.5-flash-lite": { in: 0.3, out: 2.5 },
  "gemini-2.5-flash": { in: 0.3, out: 2.5 },
  "gemini-2.5-flash-lite": { in: 0.3, out: 2.5 },
  "gemini-3.8-flash": { in: 0.75, out: 3.75 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
};

export function estimateCost(model: string, input: number, output: number): { usd: number; known: boolean } {
  const price = PRICES[model];
  const rate = price ?? PRICES["gemini-3.5-flash-lite"];
  return { usd: (input * rate.in + output * rate.out) / 1_000_000, known: Boolean(price) };
}

export function priceNote(models: string[]): string {
  const unknown = models.filter((m) => !PRICES[m]);
  const basis = unknown.length
    ? `Unknown model(s) ${unknown.join(", ")} were estimated at gemini-3.5-flash-lite list rates ($0.30 / $2.50 per million).`
    : "Estimated at published list rates.";
  return `${basis} Gemini's free tier is $0 until the quota runs out. Thinking tokens are counted as output.`;
}

export function retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(60_000, seconds * 1000);
    const when = Date.parse(retryAfterHeader);
    if (!Number.isNaN(when)) return Math.min(60_000, Math.max(0, when - Date.now()));
  }
  return Math.min(30_000, 1000 * 2 ** attempt);
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const parse = (s: string) => JSON.parse(s);
  try {
    return parse(trimmed);
  } catch {
    /* keep looking */
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) return parse(fence[1]);
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return parse(trimmed.slice(start, end + 1));
  throw new Error("The model did not return JSON.");
}

function zodError(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

function charge(call: { budget?: TokenBudget }, input: number, output: number) {
  call.budget?.add(input, output);
}

function ensureBudget(call: { budget?: TokenBudget; step: string }) {
  if (call.budget?.exceeded()) throw new TokenBudgetError();
}

export class PaceLimiter {
  private next = 0;
  private gapMs: number;
  private readonly baseMs: number;
  constructor(gapMs: number) {
    this.gapMs = gapMs;
    this.baseMs = gapMs;
  }
  /** After a 429 or 503, space later calls further apart for this run. */
  slowDown() {
    this.gapMs = Math.min(20_000, Math.max(this.gapMs, this.baseMs, 1_000) * 2);
  }
  async wait() {
    if (this.gapMs <= 0) return;
    const now = Date.now();
    const slot = Math.max(now, this.next);
    this.next = slot + this.gapMs;
    const delay = slot - now;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

export class TransientModelError extends Error {}

export function isTransientModelError(error: unknown): boolean {
  if (error instanceof TransientModelError) return true;
  return isTransientFetchError(error) || /Gemini HTTP (429|500|503)|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|rate limit/i.test(errorText(error));
}

export function isTimeLimitStop(error: unknown): boolean {
  return /run time limit/i.test(errorText(error));
}

export function isTransientFetchError(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  const message = `${errorText(error)} ${cause?.code || ""} ${cause?.message || ""}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network error|UND_ERR/i.test(message);
}

function errorText(error: unknown): string {
  return (error as Error)?.message || "";
}

/** True when waiting `waitMs` would run past the audit deadline. */
export function retryWouldExceed(now: number, waitMs: number, deadline?: number): boolean {
  if (deadline == null) return false;
  return now + waitMs > deadline - 1_500;
}

/** Other current Flash models to try when the primary keeps returning 503. Gemini 2.5 is not listed; it now 404s. */
export function fallbackModelList(primary: string, envValue: string | undefined = process.env.GEMINI_FALLBACK_MODELS): string[] {
  const defaults = ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
  const raw = envValue === undefined ? defaults : envValue.split(",");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const model = item.trim();
    if (!model || model === primary || seen.has(model)) continue;
    seen.add(model);
    out.push(model);
  }
  return out;
}

export class ModelRoster {
  private index = 0;
  private failures = 0;
  private models: string[];
  constructor(models: string[]) {
    this.models = models.length ? models : ["gemini-3.5-flash-lite"];
  }
  current(): string {
    return this.models[Math.min(this.index, this.models.length - 1)];
  }
  noteFailure(kind: "transient" | "missing") {
    if (kind === "missing") {
      this.advance();
      return;
    }
    this.failures += 1;
    if (this.failures >= 2) this.advance();
  }
  noteSuccess() {
    this.failures = 0;
  }
  private advance() {
    this.failures = 0;
    if (this.index < this.models.length - 1) this.index += 1;
  }
}

type ThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM";

export class GeminiProvider implements LLMProvider {
  private thinking: ThinkingLevel;
  private limiter: PaceLimiter;
  private apiKey: string;
  private roster: ModelRoster;
  constructor(roster: ModelRoster, thinking: ThinkingLevel, limiter: PaceLimiter, apiKey = process.env.GEMINI_API_KEY || "") {
    this.roster = roster;
    this.thinking = thinking;
    this.limiter = limiter;
    this.apiKey = apiKey;
  }
  get model(): string {
    return this.roster.current();
  }

  async structured<T extends z.ZodType>(call: StructuredCall<T>) {
    ensureBudget(call);
    const started = Date.now();
    let repair: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let lastError = "The model returned nothing usable.";

    for (let repairPass = 0; repairPass < 2; repairPass++) {
      const text = repair ? `${call.text}\n\nYour previous JSON failed validation: ${repair}\nReturn only corrected JSON.` : call.text;
      const payload = await this.generate(call, text, repairPass === 0);
      inputTokens += payload.inputTokens;
      outputTokens += payload.outputTokens;
      try {
        const data = call.schema.parse(extractJson(payload.text));
        charge(call, inputTokens, outputTokens);
        return {
          data,
          usage: { step: call.step, model: this.model, inputTokens, outputTokens, latencyMs: Date.now() - started },
        };
      } catch (error) {
        lastError = error instanceof Error && "issues" in error ? zodError(error as z.ZodError) : (error as Error).message;
        repair = lastError;
      }
    }
    charge(call, inputTokens, outputTokens);
    throw new Error(`The ${call.step} step returned output that didn't match the schema (${lastError}).`);
  }

  private async generate(call: StructuredCall<z.ZodType>, text: string, withThinking: boolean) {
    const parts: Record<string, unknown>[] = [];
    for (const img of call.images ?? []) {
      parts.push({ text: `Screenshot ${img.id}: ${img.caption}` });
      parts.push({ inlineData: { mimeType: "image/jpeg", data: img.jpeg.toString("base64") } });
    }
    parts.push({ text });
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: call.maxTokens ?? 4096,
      responseMimeType: "application/json",
    };
    const responseSchema = geminiResponseSchema(call.schema);
    if (responseSchema) generationConfig.responseJsonSchema = responseSchema;
    if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: this.thinking };

    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: call.system }] },
      contents: [{ role: "user", parts }],
      generationConfig,
    };

    const posted = await this.post(body, withThinking, Boolean(responseSchema), call.deadline);
    const json = posted.json;
    const candidate = json.candidates?.[0];
    const finish = candidate?.finishReason;
    if (json.promptFeedback?.blockReason || finish === "SAFETY") {
      throw new ModelRefusalError(`The model declined the ${call.step} step.`);
    }
    if (finish === "MAX_TOKENS") throw new Error(`The ${call.step} step ran out of output tokens.`);
    const textOut = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought && part.text)
      .map((part) => part.text)
      .join("");
    if (!textOut.trim()) throw new Error(`The ${call.step} step returned an empty response.`);
    const usage = json.usageMetadata;
    const thoughts = usage?.thoughtsTokenCount ?? 0;
    return {
      text: textOut,
      inputTokens: usage?.promptTokenCount ?? 0,
      outputTokens: (usage?.candidatesTokenCount ?? 0) + thoughts,
      model: posted.model,
    };
  }

  private async post(
    body: Record<string, unknown>,
    allowThinkingRetry: boolean,
    allowSchemaRetry: boolean,
    deadline?: number,
  ): Promise<{ json: GeminiResponse; model: string }> {
    if (!this.apiKey) throw new Error("Set GEMINI_API_KEY. Gemini is the default model provider.");
    let last = "Gemini request failed.";
    for (let attempt = 0; attempt < 8; attempt++) {
      if (retryWouldExceed(Date.now(), 0, deadline)) {
        throw new TransientModelError(`Stopped retrying because the run time limit was reached (${last}).`);
      }
      await this.limiter.wait();
      if (retryWouldExceed(Date.now(), 0, deadline)) {
        throw new TransientModelError(`Stopped retrying because the run time limit was reached (${last}).`);
      }
      const model = this.roster.current();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
          body: JSON.stringify(body),
        });
      } catch (error) {
        if (!isTransientFetchError(error)) throw error;
        last = `network error: ${errorText(error)}`;
        this.roster.noteFailure("transient");
        this.limiter.slowDown();
        await this.pauseForRetry(attempt, null, deadline, last);
        continue;
      }
      if (response.status === 404) {
        last = `Gemini HTTP 404 for ${model}`;
        await response.arrayBuffer().catch(() => undefined);
        const before = model;
        this.roster.noteFailure("missing");
        if (this.roster.current() === before) throw new Error(`${last}. No fallback model is left.`);
        continue;
      }
      if (response.status === 429 || response.status === 503 || response.status === 500) {
        last = `Gemini HTTP ${response.status} from ${model}`;
        await response.arrayBuffer().catch(() => undefined);
        this.roster.noteFailure("transient");
        this.limiter.slowDown();
        await this.pauseForRetry(attempt, response.headers.get("retry-after"), deadline, last);
        continue;
      }
      if (response.status === 400 && body.generationConfig && typeof body.generationConfig === "object") {
        const raw = await response.text();
        const config = { ...(body.generationConfig as Record<string, unknown>) };
        const schemaRejected = allowSchemaRetry && /schema|responseJsonSchema|response_json_schema|unknown field/i.test(raw);
        if (schemaRejected && "responseJsonSchema" in config) {
          delete config.responseJsonSchema;
          body = { ...body, generationConfig: config };
          allowSchemaRetry = false;
          continue;
        }
        if (allowThinkingRetry && /thinking/i.test(raw) && "thinkingConfig" in config) {
          delete config.thinkingConfig;
          body = { ...body, generationConfig: config };
          allowThinkingRetry = false;
          continue;
        }
        throw new Error(`Gemini HTTP 400: ${raw.replace(this.apiKey, "[redacted]").slice(0, 280)}`);
      }
      const raw = await response.text();
      if (!response.ok) {
        throw new Error(`Gemini HTTP ${response.status}: ${raw.replace(this.apiKey, "[redacted]").slice(0, 280)}`);
      }
      this.roster.noteSuccess();
      return { json: JSON.parse(raw) as GeminiResponse, model };
    }
    throw new TransientModelError(`${last} Gave up after retries. The model was busy or rate-limited; the task can be tried again.`);
  }

  private async pauseForRetry(attempt: number, retryAfter: string | null, deadline: number | undefined, last: string) {
    const wait = Math.min(12_000, retryDelayMs(attempt, retryAfter)) + Math.floor(Math.random() * 400);
    if (retryWouldExceed(Date.now(), wait, deadline)) {
      throw new TransientModelError(`Stopped retrying because the run time limit was reached (${last}).`);
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

interface GeminiResponse {
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export class ClaudeProvider implements LLMProvider {
  model: string;
  private client = new Anthropic();
  constructor(model?: string) {
    this.model = model || process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
  }

  async structured<T extends z.ZodType>(call: StructuredCall<T>) {
    ensureBudget(call);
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
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") throw new ModelRefusalError(`The model declined the ${call.step} step.`);
    if (response.stop_reason === "max_tokens") throw new Error(`The ${call.step} step ran out of output tokens.`);
    const data = response.parsed_output;
    if (data == null) throw new Error(`The ${call.step} step returned output that didn't match the schema.`);
    const usage = {
      step: call.step,
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      latencyMs: Date.now() - started,
    };
    charge(call, usage.inputTokens, usage.outputTokens);
    return { data: data as z.infer<T>, usage };
  }
}

export interface ModelStack {
  journey: LLMProvider;
  findings: LLMProvider;
}

export function createModelStack(): ModelStack {
  const choice = (process.env.LLM_PROVIDER || "gemini").toLowerCase();
  if (choice === "anthropic") {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY.");
    const journey = new ClaudeProvider(process.env.CLAUDE_MODEL || "claude-sonnet-5-5");
    const findings = process.env.CLAUDE_FINDINGS_MODEL
      ? new ClaudeProvider(process.env.CLAUDE_FINDINGS_MODEL)
      : journey;
    return { journey, findings };
  }
  if (choice !== "gemini") throw new Error(`Unknown LLM_PROVIDER "${choice}". Use gemini or anthropic.`);
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("Set GEMINI_API_KEY. Gemini is the default. Anthropic is optional via LLM_PROVIDER=anthropic and ANTHROPIC_API_KEY.");
  }
  const limiter = new PaceLimiter(Number.isFinite(Number(process.env.GEMINI_MIN_INTERVAL_MS))
    ? Number(process.env.GEMINI_MIN_INTERVAL_MS)
    : 4000);
  const journeyModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const findingsModel = process.env.GEMINI_FINDINGS_MODEL || "";
  const findingsThinking = (process.env.GEMINI_FINDINGS_THINKING || "LOW").toUpperCase();
  const thinking: ThinkingLevel = findingsThinking === "MEDIUM" || findingsThinking === "MINIMAL" ? findingsThinking : "LOW";
  const journeyRoster = new ModelRoster([journeyModel, ...fallbackModelList(journeyModel)]);
  const findingsRoster = findingsModel
    ? new ModelRoster([findingsModel, ...fallbackModelList(findingsModel)])
    : journeyRoster;
  return {
    journey: new GeminiProvider(journeyRoster, "MINIMAL", limiter),
    findings: new GeminiProvider(findingsRoster, thinking, limiter),
  };
}
