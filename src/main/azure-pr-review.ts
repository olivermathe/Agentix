import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { azureToken } from './azure';
import { git, gitEnvironment } from './repository';
import { runLocal } from './local-process';
import type { McpTool, ToolInputs, ToolResult } from '../shared/tools';

const guid = /^[a-f0-9-]{36}$/i;
const commit = /^[a-f0-9]{40}$/i;
const pageSize = 12;
const fileLimit = 256_000;
const patchLimit = 38_000;
const name = 'agentix_azure_pr_diff';

export function azurePrDiffTool(serverId: string): McpTool {
  return {
    id: `mcp:${serverId}:${name}`, kind: 'mcp', serverId, remoteName: name, readOnly: true,
    name: 'Azure DevOps · Diff do pull request',
    description: 'Use para revisar código após identificar o ID do PR em um card. Lê estado, destino, arquivos e diff unificado da última iteração contra o commit comum. Prioriza o diff em clone temporário e usa o login do Azure CLI. Se houver nextOffset, use-o para continuar a cobertura.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['project', 'pullRequestId'],
      properties: {
        project: { type: 'string', minLength: 1, maxLength: 160 },
        pullRequestId: { type: 'integer', minimum: 1, maximum: 2147483647 },
        offset: { type: 'integer', minimum: 0, maximum: 10000 },
      },
    },
  };
}

interface PullRequest {
  pullRequestId: number;
  title: string;
  status: string;
  sourceRefName: string;
  targetRefName: string;
  repository: { id: string; name: string; project: { id: string } };
  forkSource?: { repository?: { id?: string; project?: { id?: string } } };
}

interface Iteration {
  id: number;
  commonRefCommit?: { commitId: string };
  sourceRefCommit?: { commitId: string };
}

interface Change {
  changeType: string;
  originalPath?: string;
  sourceServerItem?: string;
  item: { path: string; gitObjectType?: string };
}

interface DiffFile {
  path: string;
  oldPath?: string;
  changeType: string;
  diff?: string;
  diffSource?: 'azure-api';
  unavailable?: string;
}

async function readFileVersion(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Conteúdo do arquivo indisponível.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > fileLimit) throw new Error('Arquivo acima do limite da revisão.');
      if (value.includes(0)) throw new Error('Arquivo binário.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = Buffer.concat(chunks);
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('Arquivo sem texto UTF-8.'); }
  return bytes;
}

export async function readAzurePrDiff(organization: string, parameters: ToolInputs, outerSignal: AbortSignal, report?: (label: string) => void): Promise<ToolResult> {
  const { project, pullRequestId, offset = 0 } = parameters as { project: string; pullRequestId: number; offset?: number };
  if (!/^[a-z\d][a-z\d-]{0,49}$/i.test(organization) || project === '.' || project === '..' || /[\/\\\x00-\x1f]/.test(project)) {
    throw new Error('Organização ou projeto do PR inválido.');
  }
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(210000)]);
  const token = await azureToken(signal);
  const origin = `https://dev.azure.com/${organization}/`;
  const api = (projectId: string) => `${origin}${encodeURIComponent(projectId)}/_apis/git/`;

  async function azureGet(base: string, route: string, params: Record<string, string> = {}, accept = 'application/json') {
    const url = new URL(base + route);
    url.search = new URLSearchParams({ 'api-version': '7.1', ...params }).toString();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: accept },
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Azure DevOps retornou HTTP ${response.status} na leitura do PR.`);
    }
    return response;
  }

  const pr = await (await azureGet(api(project), `pullrequests/${pullRequestId}`)).json() as PullRequest;
  const repo = pr.repository;
  if (pr.pullRequestId !== pullRequestId || !guid.test(repo?.id ?? '') || !guid.test(repo?.project?.id ?? '')) {
    throw new Error('O Azure DevOps retornou um pull request sem repositório válido.');
  }
  const prRoute = `repositories/${repo.id}/pullRequests/${pullRequestId}`;
  const base = api(repo.project.id);
  const { value: iterations } = await (await azureGet(base, prRoute + '/iterations')).json() as { value: Iteration[] };
  const latest = iterations?.reduce<Iteration | undefined>((last, next) => !last || next.id > last.id ? next : last, undefined);
  const common = latest?.commonRefCommit?.commitId ?? '';
  const source = latest?.sourceRefCommit?.commitId ?? '';
  if (!latest || !Number.isSafeInteger(latest.id) || latest.id < 1 || !commit.test(common) || !commit.test(source)) {
    throw new Error('A última iteração do PR está sem os commits necessários para comparar o código.');
  }
  const { changeEntries = [], nextSkip } = await (await azureGet(base, `${prRoute}/iterations/${latest.id}/changes`, {
    '$compareTo': '0', '$top': String(pageSize), '$skip': String(offset),
  })).json() as { changeEntries?: Change[]; nextSkip?: number };
  const fork = pr.forkSource?.repository;
  const sourceRepo = fork ? fork.id : repo.id;
  const sourceProject = fork?.project?.id ?? repo.project.id;
  if (!sourceRepo || !guid.test(sourceRepo) || !guid.test(sourceProject)) throw new Error('Repositório de origem do PR inválido.');
  const folder = await mkdtemp(join(tmpdir(), 'agentix-pr-diff-'));
  const clone = join(folder, 'repo');
  let method: 'git-clone' | 'azure-api' = 'azure-api';
  let fallbackReason: string | undefined;

  function gitRead(args: string[], cwd: string, limit = 4000) {
    return runLocal('git', [
      '--config-env=http.https://dev.azure.com/.extraHeader=AGENTIX_AZURE_GIT_HEADER',
      '-c', 'http.followRedirects=false', '-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null',
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '--no-pager', '--literal-pathspecs', ...args,
    ], {
      cwd, signal, limit, timeout: 35000, stdoutOnly: true,
      env: { ...gitEnvironment, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: undefined, GIT_TEMPLATE_DIR: undefined,
        GIT_TRACE: '0', GIT_TRACE_CURL: '0', GIT_CURL_VERBOSE: '0',
        AGENTIX_AZURE_GIT_HEADER: 'Authorization: Bearer ' + token },
    });
  }

  function cloneUrl(projectId: string, repositoryId: string) {
    return `${origin}${projectId}/_git/${repositoryId}`;
  }
  const files: DiffFile[] = [];
  let used = 0;
  let continuation = nextSkip && nextSkip > offset ? nextSkip : undefined;

  function fileVersion(repositoryId: string, projectId: string, path: string, sha: string) {
    return azureGet(api(projectId), `repositories/${repositoryId}/items`, {
      path, 'versionDescriptor.versionType': 'commit', 'versionDescriptor.version': sha, download: 'true',
    }, 'application/octet-stream').then(readFileVersion);
  }

  try {
    if (changeEntries.length) {
      report?.(`Clonando o repositório temporário do PR #${pullRequestId}`);
      const cloned = await gitRead(['clone', '--no-checkout', '--no-tags', '--depth=1', '--filter=blob:none',
        '--', cloneUrl(repo.project.id, repo.id), clone], folder);
      signal.throwIfAborted();
      if (cloned.exitCode === 0 && !cloned.error) {
        const fetchBase = await gitRead(['fetch', '--no-tags', '--depth=1', '--filter=blob:none', 'origin',
          ...(sourceRepo === repo.id && sourceProject === repo.project.id ? [common, source] : [common])], clone);
        signal.throwIfAborted();
        if (fetchBase.exitCode === 0 && !fetchBase.error) {
          const fetchFork = sourceRepo !== repo.id || sourceProject !== repo.project.id
            ? await gitRead(['fetch', '--no-tags', '--depth=1', '--filter=blob:none', cloneUrl(sourceProject, sourceRepo), source], clone)
            : undefined;
          signal.throwIfAborted();
          if (!fetchFork || (fetchFork.exitCode === 0 && !fetchFork.error)) method = 'git-clone';
        }
        if (method !== 'git-clone') fallbackReason = 'O Git não conseguiu obter os commits exatos da iteração.';
      } else {
        fallbackReason = 'O Git não conseguiu clonar o repositório.';
      }
      report?.(method === 'git-clone' ? `Calculando diff local do PR #${pullRequestId}` :
        `Usando a API para obter o diff do PR #${pullRequestId}`);
    }
    for (const [index, change] of changeEntries.entries()) {
      signal.throwIfAborted();
      const path = change.item?.path;
      if (!path || change.item?.gitObjectType === 'tree') continue;
      const changes = change.changeType.toLowerCase().split(/[,\s]+/);
      const oldPath = change.originalPath || change.sourceServerItem || path;
      const file: DiffFile = { path, oldPath: oldPath === path ? undefined : oldPath, changeType: change.changeType };
      try {
        const local = method === 'git-clone' ? await gitRead(['diff', '--no-ext-diff', '--no-textconv', '--no-color',
          '--find-renames', common, source, '--', ...new Set([oldPath, path].map(value => value.replace(/^\//, '')))], clone, patchLimit) : undefined;
        signal.throwIfAborted();
        let output = local?.output ?? '';
        let truncated = local?.truncated ?? false;
        if (!local || local.error || local.exitCode !== 0) {
          if (local) file.diffSource = 'azure-api';
          const [before, after] = await Promise.all([
            changes.includes('add') ? undefined : fileVersion(repo.id, repo.project.id, oldPath, common),
            changes.includes('delete') ? undefined : fileVersion(sourceRepo, sourceProject, path, source),
          ]);
          if (before) await writeFile(join(folder, 'before'), before);
          if (after) await writeFile(join(folder, 'after'), after);
          const patch = await git(['--no-pager', 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color',
            '--', before ? 'before' : '/dev/null', after ? 'after' : '/dev/null'], folder, signal, patchLimit);
          if (patch.error || (patch.exitCode !== 0 && patch.exitCode !== 1)) throw new Error('Não foi possível comparar as versões.');
          output = patch.output.slice(Math.max(0, patch.output.indexOf('\n') + 1));
          truncated = patch.truncated;
        }
        if (files.length && used + output.length > patchLimit) {
          continuation = offset + index;
          break;
        }
        file.diff = output;
        if (/^Binary files .* differ$/m.test(output)) file.unavailable = 'Arquivo binário.';
        if (truncated) file.unavailable = 'Diff parcial. O arquivo excedeu o limite de linhas fornecidas.';
        used += output.length;
      } catch (error) {
        signal.throwIfAborted();
        file.unavailable = error instanceof Error ? error.message : 'Falha ao ler as versões do arquivo.';
      }
      files.push(file);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  return { status: 200, body: JSON.stringify({
    pullRequestId, title: pr.title, status: pr.status, source: pr.sourceRefName, target: pr.targetRefName,
    url: `${origin}${encodeURIComponent(project)}/_git/${encodeURIComponent(repo.name)}/pullrequest/${pullRequestId}`,
    iteration: latest.id, baseCommit: common, sourceCommit: source, diffSource: method, fallbackReason, offset, nextOffset: continuation, files,
  }) };
}
