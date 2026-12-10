// The journey planner. The cheap model sees the accessible structure of the
// page (controls and visible text), not a screenshot, so a full run stays small.
import type { CallUsage, LLMProvider } from "./llm.ts";
import { TokenBudget } from "./config.ts";
import { taskKind } from "./evidence.ts";
import { JOURNEY_SYSTEM, untrusted } from "./prompts.ts";
import { ActionBatch, type ActionBatch as ActionBatchType } from "./schemas.ts";
import type { DriverContext, JourneyDriver } from "./journey.ts";

export class LlmJourneyDriver implements JourneyDriver {
  private provider: LLMProvider;
  private budget: TokenBudget;
  private usage: CallUsage[];
  private deadline: number;
  constructor(provider: LLMProvider, budget: TokenBudget, usage: CallUsage[], deadline: number) {
    this.provider = provider;
    this.budget = budget;
    this.usage = usage;
    this.deadline = deadline;
  }

  async next(ctx: DriverContext): Promise<ActionBatchType> {
    const controls = ctx.page.elements
      .slice(0, 50)
      .map((el) => {
        const kind = [el.tag, el.type && el.type !== el.tag ? el.type : "", el.role ? `role=${el.role}` : ""].filter(Boolean).join(" ");
        const where = el.inView ? "" : " below the fold";
        const href = el.href ? ` -> ${el.href}` : "";
        return `${el.id} [${kind}] "${el.name}"${href}${where}`;
      })
      .join("\n");
    const history = ctx.history.map((step) => `- ${step.action} ${step.target} at ${step.url}: ${step.result}`).join("\n");
    const text = [
      `Persona ${ctx.persona.name} (${ctx.persona.label}).`,
      ctx.persona.context,
      `Their goal: ${ctx.persona.primary_goal}`,
      `Use case ${ctx.useCase.id}: ${ctx.useCase.title}`,
      `Scenario: ${ctx.useCase.scenario}`,
      `They start: ${ctx.useCase.start_state}`,
      `The task is done when: ${ctx.useCase.success_criteria}`,
      `Hints (goals, not selectors): ${ctx.useCase.task_hints.join("; ") || "(none)"}`,
      `Actions taken so far: ${ctx.stepCount} of ${ctx.maxSteps}.`,
      journeyGuidance(ctx),
      ctx.stuck ? `Do not repeat yourself. ${ctx.stuck}` : "",
      `Recent steps:\n${history || "(none)"}`,
      untrusted(
        "current page",
        [`URL: ${ctx.page.url}`, `Title: ${ctx.page.title}`, `Headings:\n${ctx.page.headings.join("\n") || "(none)"}`, `Controls:\n${controls || "(none)"}`, `Visible text:\n${ctx.page.bodyText.slice(0, 2500)}`].join("\n"),
      ),
      "Return JSON with an actions array. Use targetId values from the control list.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await this.provider.structured({
      step: `journey:${ctx.useCase.id}:${ctx.stepCount}`,
      system: JOURNEY_SYSTEM,
      text,
      schema: ActionBatch,
      maxTokens: 900,
      budget: this.budget,
      deadline: this.deadline,
    });
    this.usage.push(result.usage);
    return { actions: result.data.actions.slice(0, 3) };
  }
}

function journeyGuidance(ctx: DriverContext): string {
  const kind = taskKind({
    title: ctx.useCase.title,
    scenario: ctx.useCase.scenario,
    hints: ctx.useCase.task_hints,
    successCriteria: ctx.useCase.success_criteria,
  });
  if (kind === "cart") {
    return "This task ends in the cart. Type a book title or author into the search box. Do not type a menu, category, or section heading such as Fiction, Browse Fiction, Bestsellers, Top Books, or Now Trending. Start at the top of the page. If no suggestion list appears, press Enter and use the results. Do not type a product address. Open one result whose title matches the search and whose language matches the query, add it to the cart, then open the cart and stop when the cart page shows the item. Do not stop on the product page. If a product page stays blank or says it could not load, go back to the results and open another edition. Do not return to the homepage, and do not go to checkout or payment.";
  }
  if (kind === "details") {
    return "This task ends on a listing or product page, not on the search results. Type the query into the main search box, open one matching result, and stop when its price, rooms, or description are visible. Do not enter personal details or payment. Do not click a city shortcut first.";
  }
  if (kind === "search") {
    return "This is a search task. Your first action must be typing into the main search box (Where to, Destination, or Search). Do not click a city in the header or a shortcut chip first. If a click did nothing or the page showed an error, do not press Search and do not try that control another way.";
  }
  return "";
}
