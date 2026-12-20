import { z } from "zod";
import { createModelStack, type LLMProvider } from "../llm.ts";
import type { AiJudgementItem, AiJudgementReport } from "./types.ts";
import type { PageSnapshot, SnapshotImage, SnapshotLink } from "./checks.ts";

const VerdictSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      verdict: z.enum(["meaningful", "poor"]),
      reason: z.string(),
    }),
  ),
});

export interface JudgementCandidate {
  id: string;
  kind: "alt-text" | "link-purpose";
  pageUrl: string;
  selector: string;
  text: string;
  context: string;
}

export type JudgementClient = Pick<LLMProvider, "structured">;

const GENERIC_ALT = /^(image|img|photo|picture|graphic|icon|logo|banner|spacer|untitled|alt|placeholder)$/i;
const FILENAME_ALT = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

export function geminiKeyPresent(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim());
}

export function skippedJudgement(reason: string): AiJudgementReport {
  return { status: "skipped", reason, items: [] };
}

export function filenameFromSrc(src: string): string {
  try {
    const path = new URL(src, "https://example.com").pathname;
    return path.split("/").pop() || src;
  } catch {
    return src.split("/").pop() || src;
  }
}

export function looksLikePoorAlt(image: SnapshotImage): boolean {
  if (image.alt == null) return false;
  const alt = image.alt.trim();
  if (!alt) return false;
  if (GENERIC_ALT.test(alt)) return true;
  if (FILENAME_ALT.test(alt)) return true;
  const file = filenameFromSrc(image.src).replace(/\.[^.]+$/, "");
  if (file && alt.toLowerCase() === file.toLowerCase()) return true;
  if (image.nearbyText && alt.toLowerCase() === image.nearbyText.toLowerCase() && alt.length > 40) return true;
  return false;
}

export function collectJudgementCandidates(snapshots: readonly PageSnapshot[]): JudgementCandidate[] {
  const out: JudgementCandidate[] = [];
  let n = 0;
  for (const snapshot of snapshots) {
    for (const image of snapshot.images) {
      if (image.alt == null) continue;
      n += 1;
      out.push({
        id: `img-${n}`,
        kind: "alt-text",
        pageUrl: snapshot.url,
        selector: image.selector,
        text: image.alt,
        context: `${image.nearbyText} src=${filenameFromSrc(image.src)}`,
      });
    }
    for (const link of snapshot.links) {
      n += 1;
      out.push({
        id: `lnk-${n}`,
        kind: "link-purpose",
        pageUrl: snapshot.url,
        selector: link.selector,
        text: link.text,
        context: `${link.context} href=${link.href}`,
      });
    }
  }
  return out.slice(0, 40);
}

export function heuristicJudgement(candidates: readonly JudgementCandidate[], snapshots: readonly PageSnapshot[]): AiJudgementItem[] {
  const images = snapshots.flatMap((s) => s.images.map((img) => ({ ...img, url: s.url })));
  return candidates.map((c) => {
    if (c.kind === "alt-text") {
      const image = images.find((img) => img.selector === c.selector && img.url === c.pageUrl);
      const poor = image ? looksLikePoorAlt(image) : GENERIC_ALT.test(c.text.trim()) || FILENAME_ALT.test(c.text.trim());
      return {
        kind: c.kind,
        pageUrl: c.pageUrl,
        selector: c.selector,
        text: c.text,
        verdict: poor ? "poor" : "meaningful",
        reason: poor
          ? "Heuristic: alt text looks generic, filename-like, or redundant with nearby text."
          : "Heuristic: alt text is present and does not look generic or filename-like.",
      };
    }
    const poor = /^(click here|read more|more|here|learn more)$/i.test(c.text.trim());
    return {
      kind: c.kind,
      pageUrl: c.pageUrl,
      selector: c.selector,
      text: c.text,
      verdict: poor ? "poor" : "meaningful",
      reason: poor
        ? "Heuristic: link text does not name the destination."
        : "Heuristic: link text is specific enough without a model.",
    };
  });
}

export async function runAiJudgement(input: {
  snapshots: readonly PageSnapshot[];
  client?: JudgementClient | null;
  apiKey?: string | null;
}): Promise<AiJudgementReport> {
  const key = input.apiKey === undefined ? process.env.GEMINI_API_KEY : input.apiKey;
  const candidates = collectJudgementCandidates(input.snapshots);
  if (candidates.length === 0) {
    return {
      status: key ? "evaluated" : "skipped",
      reason: key
        ? "No images with alt text or links were available for AI judgement."
        : "AI judgement skipped: GEMINI_API_KEY is not set. Alt-text quality and link purpose in context were not evaluated by the model.",
      items: [],
    };
  }

  let client = input.client ?? null;
  if (!client) {
    if (!key || !String(key).trim()) {
      return skippedJudgement(
        "AI judgement skipped: GEMINI_API_KEY is not set. Alt-text quality and link purpose in context were not evaluated by the model.",
      );
    }
    try {
      client = createModelStack().findings;
    } catch (error) {
      return skippedJudgement(
        `AI judgement skipped: ${(error as Error).message}. Alt-text quality and link purpose in context were not evaluated.`,
      );
    }
  }

  try {
    const payload = candidates.map((c) => ({
      id: c.id,
      kind: c.kind,
      text: c.text,
      context: c.context,
    }));
    const { data } = await client.structured({
      step: "a11y-judgement",
      system:
        "You judge accessibility text quality. For alt-text, meaningful means the alt describes the image in context; poor means generic, filename-like, redundant, or misleading. For links, meaningful means the purpose is clear from the link text and nearby context; poor means the purpose is ambiguous. Return JSON only.",
      text: `Judge each item. Use verdict meaningful or poor.\n${JSON.stringify(payload)}`,
      schema: VerdictSchema,
      maxTokens: 2048,
    });
    const byId = new Map(data.items.map((item) => [item.id, item]));
    const items: AiJudgementItem[] = candidates.map((c) => {
      const hit = byId.get(c.id);
      return {
        kind: c.kind,
        pageUrl: c.pageUrl,
        selector: c.selector,
        text: c.text,
        verdict: hit?.verdict ?? "skipped",
        reason: hit?.reason ?? "The model did not return a verdict for this item.",
      };
    });
    return {
      status: "evaluated",
      reason: `AI judgement evaluated ${items.length} image and link item(s) with the configured Gemini client.`,
      items,
    };
  } catch (error) {
    return {
      status: "not evaluated",
      reason: `AI judgement failed and was not used: ${(error as Error).message}`,
      items: [],
    };
  }
}

export function findingsFromAiJudgement(report: AiJudgementReport): import("./types.ts").A11yFinding[] {
  // Findings are assembled in findings.ts to keep standard refs in one place.
  void report;
  return [];
}
