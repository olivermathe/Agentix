import { AsyncLocalStorage } from 'node:async_hooks';
import type { ModelTokenUsage } from '../shared/library';

type Counts = Omit<ModelTokenUsage, 'partial'>;
const counters = new AsyncLocalStorage<(Counts | undefined)[]>();

export function collectTurnUsage<T>(action: () => T): T {
  return counters.run([], action);
}

export function usageRecorder() {
  const calls = counters.getStore();
  return calls ? (counts: Counts | undefined) => calls.push(counts) : undefined;
}

export function turnTokenUsage(): ModelTokenUsage | null {
  const calls = counters.getStore() ?? [];
  const values = calls.filter((value): value is Counts => value !== undefined);
  return values.length ? { ...sum(values), partial: values.length !== calls.length || undefined } : null;
}

function sum(values: Counts[]): Counts {
  const total: Counts = { input: 0, output: 0 };
  for (const value of values) {
    total.input += value.input;
    total.output += value.output;
    if (value.cachedInput !== undefined) total.cachedInput = (total.cachedInput ?? 0) + value.cachedInput;
  }
  return total;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function token(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function counts(input: unknown, output: unknown, cached: unknown): Counts | undefined {
  const i = token(input);
  const o = token(output);
  if (i === undefined || o === undefined) return undefined;
  return { input: i, output: o, cachedInput: token(cached) };
}

export function cliEventUsage(cli: string, event: Record<string, unknown>): Counts | undefined {
  const usage = object(event.usage);
  if (!usage) return undefined;
  if (cli === 'claude' && event.type === 'result') {
    const result = counts(usage.input_tokens, usage.output_tokens, usage.cache_read_input_tokens);
    if (result) result.input += (result.cachedInput ?? 0) + (token(usage.cache_creation_input_tokens) ?? 0);
    return result;
  }
  if (cli === 'codex' && event.type === 'turn.completed') {
    return counts(usage.input_tokens, usage.output_tokens, usage.cached_input_tokens);
  }
  return undefined;
}

export function copilotSessionUsage(data: unknown): Counts | undefined {
  const payload = object(data);
  if (!payload) return undefined;
  const models = object(payload.modelMetrics);
  if (!models) return undefined;
  const values = Object.values(models);
  const usage = values.map(value => {
    const stats = object(object(value)?.usage);
    return stats ? counts(stats.inputTokens, stats.outputTokens, stats.cacheReadTokens) : undefined;
  });
  return usage.length && usage.every(value => value !== undefined) ? sum(usage) : undefined;
}
