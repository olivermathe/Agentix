import { planInstructions } from '../shared/plan-prompt';
import type { AzureCard, Plan, PlannerExecutor } from '../shared/contracts';

const keys = ['items', 'risks', 'localTests', 'qaTests', 'questions'] as const;
type Sections = Record<typeof keys[number], string[]>;

export const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: keys,
  properties: Object.fromEntries(keys.map((key) => [key, { type: 'array', items: { type: 'string' } }])),
};

export function planPrompt(card: AzureCard, executor: PlannerExecutor, prior?: Plan, feedback?: string): string {
  const { id, revision, title, type, status, description, acceptance, reproSteps } = card;
  const context = JSON.stringify({ card: { id, revision, title, type, status, description, acceptance, reproSteps }, prior, feedback });
  return planInstructions(executor) + '\n' + context;
}

export function validatePlan(data: unknown, executor: PlannerExecutor, prior?: Plan): Plan {
  if (!data || typeof data !== 'object') throw new Error(`O plano retornado por ${executor} é inválido.`);
  const sections = {} as Sections;
  for (const key of keys) {
    const entries = (data as Record<string, unknown>)[key];
    if (!Array.isArray(entries) || entries.length > 20 ||
        entries.some((item) => typeof item !== 'string' || !item.trim() || item.length > 1600)) {
      throw new Error(`O plano retornado por ${executor} está incompleto ou fora do formato.`);
    }
    sections[key] = entries.map((item: string) => item.trim());
  }
  if (!sections.items.length || !sections.localTests.length || !sections.qaTests.length) {
    throw new Error('O plano precisa conter implementação, verificações locais e validação em QA.');
  }
  return { version: (prior?.version ?? 0) + 1, ...sections };
}
