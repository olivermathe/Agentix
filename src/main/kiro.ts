import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './cli';
import type { NativeMcpSession } from './session-mcp';
import type { PromptObserver } from './prompt-history';
import { planPrompt, validatePlan } from './plan';
import type { AzureCard, Plan } from '../shared/contracts';

function parseKiroPlan(output: string): unknown {
  const clean = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  const block = /<agentix_plan>\s*([\s\S]*?)\s*<\/agentix_plan>/i.exec(clean)?.[1];
  try { return JSON.parse(block ?? clean.trim()); }
  catch { throw new Error('O Kiro não devolveu uma resposta estruturada. Tente novamente.'); }
}

async function runKiroAgent(prompt: string, cwd: string, createFiles: boolean, signal?: AbortSignal, observePrompt?: PromptObserver, mcp?: NativeMcpSession, skillFiles: string[] = []) {
  const name = 'agentix-planner';
  const agents = join(cwd, '.kiro', 'agents');
  await mkdir(agents, { recursive: true });
  await writeFile(join(agents, name + '.json'), JSON.stringify({
    name,
    description: createFiles ? 'Criação de arquivos para a conversa no Agentix' : 'Planejamento de um card no Agentix',
    tools: [...(createFiles ? ['write'] : []), ...(mcp ? ['@agentix'] : [])],
    permissions: {
      rules: [...(createFiles ? [
        { capability: 'fs_write', match: ['output/**'], effect: 'allow' },
        { capability: 'fs_write', exclude: ['output/**'], effect: 'deny' },
      ] : []), ...(mcp ? [{ capability: 'mcp', match: ['agentix/*'], effect: 'allow' }] : []),
        ...(skillFiles.length ? [{ capability: 'skill', match: skillFiles.map(file => file.split('/')[2]), effect: 'allow' }] : [])],
    },
    includeMcpJson: false,
    mcpServers: mcp ? { agentix: { url: mcp.url, headers: { Authorization: mcp.authorization } } } : {},
    resources: skillFiles.map(file => `skill://${file}`),
  }), { mode: 0o600, flag: 'wx' });
  return runCli('kiro-cli', ['chat', '--v3', '--no-interactive', '--agent', name,
    '--trust-workspace', '--trust-tools=', ...(mcp ? ['--require-mcp-startup'] : []), '--wrap', 'never'],
  { cwd, input: prompt, signal, observePrompt, timeout: mcp ? 600000 : createFiles ? 240000 : 180000 });
}

export async function runKiroText(prompt: string, signal?: AbortSignal, observePrompt?: PromptObserver): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'agentix-kiro-'));
  try {
    return await runKiroAgent(prompt, cwd, false, signal, observePrompt);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function runKiroArtifacts(prompt: string, cwd: string, signal: AbortSignal, allowFiles: boolean, mcp: NativeMcpSession | undefined, skillFiles: string[]): Promise<string> {
  return runKiroAgent(prompt, cwd, allowFiles, signal, undefined, mcp, skillFiles);
}

export async function runKiroPlanner(prompt: string, observe?: PromptObserver): Promise<unknown> {
  return parseKiroPlan(await runKiroText(prompt, undefined, observe));
}

export async function generateKiroPlan(card: AzureCard, prior?: Plan, feedback?: string, observe?: PromptObserver): Promise<Plan> {
  const prompt = planPrompt(card, 'Kiro', prior, feedback);
  return validatePlan(await runKiroPlanner(prompt, observe), 'Kiro', prior);
}
