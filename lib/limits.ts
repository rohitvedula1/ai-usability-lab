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

export function enforcePersonaUseCaseLimits<P extends { id: string }, U extends { id: string; persona_id: string }>(
  personas: readonly P[],
  useCases: readonly U[],
): LimitResult<P, U> {
  const notes: string[] = [];
  const keptPersonas = personas.slice(0, PERSONA_MAX);
  const droppedPersonas = Math.max(0, personas.length - keptPersonas.length);
  if (droppedPersonas > 0) {
    notes.push(`Dropped ${droppedPersonas} persona(s) above the limit of ${PERSONA_MAX}.`);
  }
  if (keptPersonas.length < PERSONA_MIN) {
    notes.push(
      `Only ${keptPersonas.length} persona(s) were identified (target ${PERSONA_MIN}–${PERSONA_MAX}). None were invented to fill the gap.`,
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
    if (list.length >= USE_CASES_PER_PERSONA_MAX) {
      droppedUseCases += 1;
      continue;
    }
    list.push(useCase);
    perPersona.set(useCase.persona_id, list);
  }
  if (orphans > 0) notes.push(`Dropped ${orphans} use case(s) whose persona was not kept.`);
  if (droppedUseCases > 0) {
    notes.push(`Dropped ${droppedUseCases} use case(s) above ${USE_CASES_PER_PERSONA_MAX} per persona.`);
  }

  const keptUseCases: U[] = [];
  for (const persona of keptPersonas) {
    const list = perPersona.get(persona.id) ?? [];
    if (list.length < USE_CASES_PER_PERSONA_MIN) {
      notes.push(
        `Persona ${persona.id} has ${list.length} use case(s) (target ${USE_CASES_PER_PERSONA_MIN}–${USE_CASES_PER_PERSONA_MAX}).`,
      );
    }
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
