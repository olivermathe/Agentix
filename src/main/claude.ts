import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './cli';
import type { PromptObserver } from './prompt-history';
import { planPrompt, planSchema, validatePlan } from './plan';
import type { AzureCard, Plan } from '../shared/contracts';

export async function runClaudeStructured(prompt: string, schema: object, observePrompt?: PromptObserver): Promise<unknown> {
  const cwd = await mkdtemp(join(tmpdir(), 'agentix-claude-'));
  try {
    const output = await runCli('claude', [
      '--print', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
      '--restricted', '--tools', '', '--disallowedTools', 'mcp__*',
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--settings', '{"disableAllHooks":true}', '--no-session-persistence',
    ], { cwd, input: prompt, observePrompt, timeout: 180000 });

    let result: { is_error?: boolean; structured_output?: unknown };
    try { result = JSON.parse(output); } catch { throw new Error('Claude Code não devolveu uma resposta estruturada. Tente novamente.'); }
    return result?.is_error ? undefined : result?.structured_output;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function generateClaudePlan(card: AzureCard, prior?: Plan, feedback?: string, observe?: PromptObserver): Promise<Plan> {
  return validatePlan(await runClaudeStructured(planPrompt(card, 'Claude Code', prior, feedback), planSchema, observe), 'Claude Code', prior);
}
