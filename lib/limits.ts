// Persona and use-case caps from the Phase 0 brief (9 Dec 2026).
// The maximum is enforced here. The minimum is a target: we never invent
// personas or tasks to fill a shortfall.
export const PERSONA_MIN = 2;
export const PERSONA_MAX = 3;
export const USE_CASES_PER_PERSONA_MIN = 2;
export const USE_CASES_PER_PERSONA_MAX = 4;

export interface LimitResult<P, U> {
  personas: P[];
  useCases: U[];
  notes: string[];
  droppedPersonas: number;
  droppedUseCases: number;
}

function capped(name: string, fallback: number, hardMax: number): number {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hardMax, Math.max(1, Math.round(n)));
}

/** Phase 0 maximum, or a lower cap from MAX_PERSONAS (never above 3). */
export function personaCap(): number {
  return capped("MAX_PERSONAS", PERSONA_MAX, PERSONA_MAX);
}

/** Phase 0 maximum, or a lower cap from MAX_USE_CASES_PER_PERSONA (never above 4). */
export function useCaseCap(): number {
  return capped("MAX_USE_CASES_PER_PERSONA", USE_CASES_PER_PERSONA_MAX, USE_CASES_PER_PERSONA_MAX);
}

export function enforcePersonaUseCaseLimits<P extends { id: string }, U extends { id: string; persona_id: string }>(
  personas: readonly P[],
  useCases: readonly U[],
): LimitResult<P, U> {
  const notes: string[] = [];
  const maxPersonas = personaCap();
  const maxUseCases = useCaseCap();
  const minPersonas = Math.min(PERSONA_MIN, maxPersonas);
  const minUseCases = Math.min(USE_CASES_PER_PERSONA_MIN, maxUseCases);
  const keptPersonas = personas.slice(0, maxPersonas);
  const droppedPersonas = Math.max(0, personas.length - keptPersonas.length);
  if (droppedPersonas > 0) {
    notes.push(`Dropped ${droppedPersonas} persona(s) above the limit of ${maxPersonas}.`);
  }
  if (keptPersonas.length < minPersonas) {
    notes.push(
      `Only ${keptPersonas.length} persona(s) were identified (target ${minPersonas}–${maxPersonas}). None were invented to fill the gap.`,
    );
  }

  const ids = new Set(keptPersonas.map((p) => p.id));
  const perPersona = new Map<string, U[]>();
  let droppedUseCases = 0;
  let orphans = 0;
  for (const useCase of useCases) {
    if (!ids.has(useCase.persona_id)) {
      orphans += 1;
      continue;
    }
    const list = perPersona.get(useCase.persona_id) ?? [];
    if (list.length >= maxUseCases) {
      droppedUseCases += 1;
      continue;
    }
    list.push(useCase);
    perPersona.set(useCase.persona_id, list);
  }
  if (orphans > 0) notes.push(`Dropped ${orphans} use case(s) whose persona was not kept.`);
  if (droppedUseCases > 0) {
    notes.push(`Dropped ${droppedUseCases} use case(s) above ${maxUseCases} per persona.`);
  }

  const keptUseCases: U[] = [];
  for (const persona of keptPersonas) {
    const list = perPersona.get(persona.id) ?? [];
    if (list.length < minUseCases) {
      notes.push(`Persona ${persona.id} has ${list.length} use case(s) (target ${minUseCases}–${maxUseCases}).`);
    }
    list.forEach((useCase, index) => {
      useCase.id = `${persona.id}u${index + 1}`;
    });
    keptUseCases.push(...list);
  }

  return {
    personas: keptPersonas,
    useCases: keptUseCases,
    notes,
    droppedPersonas,
    droppedUseCases: droppedUseCases + orphans,
  };
}
