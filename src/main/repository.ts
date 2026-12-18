import { realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLocal } from './local-process';

export const gitEnvironment = {
  GIT_TERMINAL_PROMPT: '0', GIT_DIR: undefined, GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined, GIT_OBJECT_DIRECTORY: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined, GIT_EXTERNAL_DIFF: undefined,
};

export interface Repository {
  directory: string;
  origin?: string;
  key: string;
}

export function git(args: string[], cwd: string, signal?: AbortSignal, limit = 65_536) {
  return runLocal('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', ...args], {
    cwd, env: gitEnvironment, signal, timeout: 180000, limit, stdoutOnly: true,
  });
}

export async function requireGit(args: string[], cwd: string, signal?: AbortSignal) {
  const result = await git(args, cwd, signal);
  if (result.error || result.exitCode !== 0) {
    throw new Error(`Git (${args[0]}): ${(result.error ?? result.diagnostic?.trim() ?? result.output.trim()).slice(0, 2000) || 'comando interrompido.'}`);
  }
  return result.output.trim();
}

async function gitDirectory(directory: string) {
  return realpath(await requireGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], directory));
}

function serverKey(origin: string): string | undefined {
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(origin);
  const url = origin.includes('://') ? new URL(origin) : scp ? new URL('ssh://' + scp[1] + '/' + scp[2]) : undefined;
  if (!url || !['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return undefined;

  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  let azure: string[] | undefined;
  if (host === 'dev.azure.com' && parts.length === 4 && parts[2].toLowerCase() === '_git') {
    azure = [parts[0], parts[1], parts[3]];
  } else if (host === 'ssh.dev.azure.com' && parts.length === 4 && parts[0] === 'v3') {
    azure = parts.slice(1);
  } else if (host.endsWith('.visualstudio.com') && parts.at(-2)?.toLowerCase() === '_git' && parts.length >= 3) {
    azure = [host.slice(0, -'.visualstudio.com'.length), parts.at(-3)!, parts.at(-1)!];
  }
  if (azure) return 'azure:' + JSON.stringify(azure.map((part) => part.toLowerCase()));

  const repo = parts.join('/').replace(/\.git$/i, '');
  const normalized = host === 'github.com' ? repo.toLowerCase() : repo;
  const port = url.port && !(url.protocol === 'ssh:' && url.port === '22') ? ':' + url.port : '';
  return 'git:' + host + port + '/' + normalized;
}

export async function inspectRepository(path: string): Promise<Repository> {
  const directory = await requireGit(['rev-parse', '--show-toplevel'], await realpath(path));
  const upstream = await git(['remote', 'get-url', 'origin'], directory);
  if (upstream.error || (upstream.exitCode !== 0 && upstream.exitCode !== 2)) {
    throw new Error('Não foi possível resolver o remoto origin do repositório.');
  }
  if (upstream.exitCode === 2) return { directory, key: 'local:' + await gitDirectory(directory) };

  const origin = upstream.output.trim();
  const remote = !isAbsolute(origin) && !origin.startsWith('file:') ? serverKey(origin) : undefined;
  if (remote) return { directory, origin, key: remote };
  const local = origin.startsWith('file:') ? fileURLToPath(origin) : resolve(directory, origin);
  return { directory, origin: local, key: 'local:' + await gitDirectory(await realpath(local)) };
}
