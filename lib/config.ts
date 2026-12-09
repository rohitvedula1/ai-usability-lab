function intEnv(name: string, fallback: number, min: number, max: number): number {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export const limits = {
  maxStepsPerUseCase: () => intEnv("MAX_STEPS_PER_USE_CASE", 12, 3, 18),
  maxReplans: () => intEnv("MAX_JOURNEY_REPLANS", 5, 0, 8),
  concurrency: () => intEnv("USE_CASE_CONCURRENCY", 2, 1, 4),
  maxRunMs: () => intEnv("MAX_RUN_MS", 270_000, 30_000, 600_000),
  maxRunTokens: () => intEnv("MAX_RUN_TOKENS", 400_000, 20_000, 2_000_000),
  geminiMinIntervalMs: () => intEnv("GEMINI_MIN_INTERVAL_MS", 4_000, 0, 60_000),
  maxFindingShots: () => intEnv("MAX_FINDING_SCREENSHOTS", 8, 1, 16),
};

export class TokenBudget {
  inTokens = 0;
  outTokens = 0;
  max: number;
  constructor(max: number) {
    this.max = max;
  }
  add(input: number, output: number) {
    this.inTokens += input;
    this.outTokens += output;
  }
  get total() {
    return this.inTokens + this.outTokens;
  }
  exceeded() {
    return this.total >= this.max;
  }
}

export class TokenBudgetError extends Error {
  constructor() {
    super("The run reached its token budget and stopped before spending more.");
  }
}
