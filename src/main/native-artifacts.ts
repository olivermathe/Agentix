import { app } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { ChatArtifact, ChatWorkspace, LibrarySkill } from '../shared/library';
import type { Executor } from '../shared/contracts';
import { runCli } from './cli';
import { runKiroArtifacts } from './kiro';
import type { NativeMcpSession } from './session-mcp';

const safeName = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,115}\.[a-z0-9]{1,10}$/iu;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const limit = 30 * 1024 * 1024;
const supported = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.svg', '.html', '.css', '.js', '.json',
  '.csv', '.md', '.txt', '.zip', '.xlsx', '.docx', '.pptx']);
const raster: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const previewTypes: Record<string, string> = { ...raster, '.svg': 'image/svg+xml' };

function artifactDirectory(turnId: string) {
  return join(app.getPath('userData'), 'chat-artifacts', turnId);
}

export async function removeTurnArtifacts(turnId: string) {
  if (idPattern.test(turnId)) await rm(artifactDirectory(turnId), { recursive: true, force: true });
}

async function candidates(folder: string, imagesOnly = false) {
  try {
    const directory = await lstat(folder);
    if (!directory.isDirectory() || directory.isSymbolicLink() || await realpath(folder) !== folder) return [];
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && safeName.test(entry.name) &&
      (imagesOnly ? !!raster[extname(entry.name).toLowerCase()] : supported.has(extname(entry.name).toLowerCase())))
      .slice(0, 8).map(({ name }) => join(folder, name));
  } catch { return []; }
}

async function saveToWorkspace(source: string, name: string, workspace: ChatWorkspace) {
  if (await realpath(workspace.folder) !== workspace.folder) throw new Error('A pasta de trabalho mudou.');
  const extension = extname(name);
  const stem = basename(name, extension);
  for (let index = 0; index < 30; index++) {
    const target = index ? `${stem}-${index + 1}${extension}` : name;
    try {
      await copyFile(source, join(workspace.folder, target), constants.COPYFILE_EXCL);
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Já existem muitos arquivos com esse nome.');
}

export async function runNativeArtifacts(executor: Executor, prompt: string, signal: AbortSignal, turnId: string,
  report: (label: string) => void, { mcp, allowFiles, skills }: { mcp?: NativeMcpSession; allowFiles: boolean; skills: LibrarySkill[] }) {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'agentix-native-')));
  try {
    const cwd = join(scratch, 'work');
    const output = join(cwd, 'output');
    const answer = join(scratch, 'answer.txt');
    await mkdir(cwd);
    await mkdir(output);
    const skillRoot = { 'Claude Code': '.agentix-skills', Codex: '.agents', Copilot: '.github', Kiro: '.kiro' }[executor];
    const skillFiles: string[] = [];
    for (const skill of skills) {
      // Stored slugs predate today's validation rules.
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.slug)) continue;
      const relative = `${skillRoot}/skills/${skill.slug}/SKILL.md`;
      const file = join(cwd, relative);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `---\nname: ${skill.slug}\ndescription: ${JSON.stringify((skill.description.trim() || skill.name).slice(0, 1024))}\n---\n\n${skill.prompt}\n`,
        { mode: 0o600, flag: 'wx' });
      skillFiles.push(relative);
    }
    let thread = '';
    let partial = '';
    const instruction = [
      'Use as ferramentas nativas disponíveis quando o usuário pedir um artefato. Relate somente operações realizadas.',
      'Salve os arquivos finais na pasta output/ do seu diretório de execução. Use nomes simples e mantenha os arquivos no primeiro nível.',
      'O diretório é temporário. O Agentix anexa os arquivos produzidos. Alterações de projeto já preparadas pelas ferramentas da pasta não precisam ser repetidas.',
    ].join('\n');
    const input = allowFiles ? instruction + '\n\n' + prompt : prompt;
    let text: string;
    let images: string[] = [];
    if (executor === 'Claude Code') {
      let mcpConfig = '{"mcpServers":{}}';
      const pluginArgs: string[] = [];
      if (skillFiles.length) {
        const plugin = join(cwd, skillRoot);
        const manifest = join(plugin, '.claude-plugin');
        await mkdir(manifest);
        await writeFile(join(manifest, 'plugin.json'), JSON.stringify({ name: 'agentix', version: '1.0.0' }),
          { mode: 0o600, flag: 'wx' });
        pluginArgs.push('--plugin-dir', plugin);
      }
      const builtin = [...(allowFiles ? ['Write'] : []), ...(skillFiles.length ? ['Skill'] : [])];
      const allowed = [...(allowFiles ? ['Edit(./output/**)'] : []),
        ...skills.filter(skill => skillFiles.includes(`${skillRoot}/skills/${skill.slug}/SKILL.md`)).map(skill => `Skill(agentix:${skill.slug})`)];
      if (mcp) {
        const file = join(scratch, 'mcp.json');
        await writeFile(file, JSON.stringify({ mcpServers: {
          agentix: { type: 'http', url: mcp.url, headers: { Authorization: mcp.authorization } },
        } }), { mode: 0o600, flag: 'wx' });
        mcpConfig = file;
        allowed.push(...mcp.toolNames.map(name => 'mcp__agentix__' + name));
      }
      let result: { is_error?: boolean; result?: string } | undefined;
      await runCli('claude', ['--print', '--restricted', ...pluginArgs, '--tools', builtin.join(','),
        ...(allowed.length ? ['--allowedTools', ...allowed] : []),
        ...(!mcp ? ['--disallowedTools', 'mcp__*'] : ['--max-turns', '30']),
        '--strict-mcp-config', '--mcp-config', mcpConfig, '--settings', '{"disableAllHooks":true}',
        '--permission-mode', 'dontAsk', '--no-session-persistence',
        '--output-format', 'stream-json', '--verbose'], {
        cwd, signal, timeout: 600000, input,
        observeStdout: (chunk) => {
          const lines = (partial + chunk).split('\n');
          partial = lines.pop() ?? '';
          for (const line of lines) {
            try {
              const event = JSON.parse(line);
              if (event.type === 'assistant' && event.message?.content?.some(
                (block: { type: string; name?: string }) => block.type === 'tool_use' && block.name === 'Write')) {
                report?.('Claude solicitou a gravação de um arquivo');
              }
              if (event.type === 'result') result = event;
            } catch { /* Ignore output that is not a JSON event. */ }
          }
        },
      });
      if (partial) {
        try {
          const event = JSON.parse(partial);
          if (event.type === 'result') result = event;
        } catch { /* Ignore output that is not a JSON event. */ }
      }
      if (!result || result.is_error) throw new Error('O Claude Code encerrou a etapa de geração sem devolver um resultado válido.');
      text = (result.result ?? '').trim();
    } else if (executor === 'Kiro') {
      text = await runKiroArtifacts(input, cwd, signal, allowFiles, mcp, skillFiles);
    } else if (executor === 'Copilot') {
      const available = [...(allowFiles ? ['create', 'edit', 'apply_patch'] : []), ...(skillFiles.length ? ['skill'] : [])];
      const permissions = allowFiles ? [`--allow-tool=write(${output}/**)`] : [];
      const config: string[] = [];
      if (mcp) {
        const name = 'ax_' + randomBytes(5).toString('hex');
        const file = join(scratch, 'mcp.json');
        await writeFile(file, JSON.stringify({ mcpServers: {
          [name]: { type: 'http', url: mcp.url, headers: { Authorization: mcp.authorization }, tools: ['*'], timeout: 600000 },
        } }), { mode: 0o600, flag: 'wx' });
        config.push('--additional-mcp-config', '@' + file);
        available.push(...mcp.toolNames.map(tool => name + '-' + tool));
        permissions.push('--allow-tool=' + name);
      }
      text = await runCli('copilot', ['--silent', '--no-ask-user', '--no-custom-instructions', '--disable-builtin-mcps',
        '--no-auto-update', '--sync-session=off', '--trust-folder', '--disallow-temp-dir',
        '--available-tools=' + (available.join(',') || 'agentix_no_tools'), ...permissions, ...config],
      { cwd, signal, timeout: 600000, input });
    } else {
      const config = mcp ? [
        '-c', 'mcp_servers.agentix.url=' + JSON.stringify(mcp.url),
        '-c', 'mcp_servers.agentix.bearer_token_env_var="AGENTIX_SESSION_MCP_TOKEN"',
        '-c', 'mcp_servers.agentix.required=true',
        '-c', 'mcp_servers.agentix.default_tools_approval_mode="approve"',
        '-c', 'mcp_servers.agentix.tool_timeout_sec=600',
      ] : [];
      await runCli('codex', ['-a', 'never', 'exec', '--skip-git-repo-check',
        '--sandbox', allowFiles ? 'workspace-write' : 'read-only', '--ephemeral', '--ignore-user-config',
        ...(allowFiles ? ['--enable', 'image_generation'] : ['--disable', 'image_generation', '-c', 'features.shell_tool=false']),
        ...config, '-c', 'web_search="disabled"', '--json', '--output-last-message', answer, '-'], {
        cwd, signal, timeout: 600000,
        env: mcp ? { AGENTIX_SESSION_MCP_TOKEN: mcp.authorization.slice('Bearer '.length) } : undefined,
        input: allowFiles ? 'Para imagens bitmap, use image_gen se disponível.\n\n' + input : input,
        observeStdout: (chunk) => {
          if (thread) return;
          partial = (partial + chunk).slice(-8192);
          const found = /"type"\s*:\s*"thread\.started"[^\n]*?"thread_id"\s*:\s*"([^"]+)"/.exec(partial)?.[1];
          if (found && idPattern.test(found)) thread = found;
        },
      });
      text = (await readFile(answer, 'utf8').catch(() => '')).trim();
      const configuredHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
      const codexHome = await realpath(configuredHome).catch(() => configuredHome);
      if (thread) images = await candidates(join(codexHome, 'generated_images', thread), true);
    }
    signal.throwIfAborted();

    const artifacts: ChatArtifact[] = [];
    const seen = new Set<string>();
    for (const source of allowFiles ? [...await candidates(output), ...images] : []) {
      signal.throwIfAborted();
      if (artifacts.length >= 8) break;
      const info = await lstat(source);
      if (!info.isFile() || info.isSymbolicLink() || info.size === 0 || info.size > limit) continue;
      const checksum = createHash('sha256').update(await readFile(source)).digest('hex');
      if (seen.has(checksum)) continue;
      seen.add(checksum);
      const name = basename(source);
      const key = randomBytes(8).toString('hex') + '-' + name;
      await mkdir(artifactDirectory(turnId), { recursive: true });
      const saved = join(artifactDirectory(turnId), key);
      await copyFile(source, saved, constants.COPYFILE_EXCL);
      artifacts.push({ key, name, image: !!previewTypes[extname(name).toLowerCase()] });
    }
    if (artifacts.length) report?.(artifacts.length === 1 ? '1 arquivo anexado' : `${artifacts.length} arquivos anexados`);
    return { text, artifacts };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function storedArtifact(turnId: string, artifact: ChatArtifact) {
  const name = /^(?:[a-f0-9]{16}|\d)-(.+)$/.exec(artifact.key)?.[1];
  if (!idPattern.test(turnId) || !name || !safeName.test(name)) {
    throw new Error('Arquivo inválido.');
  }
  const directory = artifactDirectory(turnId);
  const file = join(directory, artifact.key);
  const info = await lstat(file);
  if (!info.isFile() || info.size > limit || dirname(await realpath(file)) !== await realpath(directory)) {
    throw new Error('Arquivo indisponível.');
  }
  return file;
}


export async function exportArtifacts(turnId: string, artifacts: ChatArtifact[], workspace: ChatWorkspace, signal: AbortSignal) {
  for (const artifact of artifacts) {
    signal.throwIfAborted();
    try { artifact.workspaceName = await saveToWorkspace(await storedArtifact(turnId, artifact), artifact.name, workspace); }
    catch { artifact.workspaceError = 'O arquivo foi anexado ao chat. A cópia na pasta de trabalho falhou.'; }
  }
}

export async function previewArtifact(turnId: string, artifact: ChatArtifact) {
  const mime = previewTypes[extname(artifact.name).toLowerCase()];
  if (!artifact.image || !mime) return undefined;
  const contents = await readFile(await storedArtifact(turnId, artifact));
  return `data:${mime};base64,${contents.toString('base64')}`;
}
