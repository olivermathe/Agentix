import { Buffer } from 'node:buffer';
import { constants, closeSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { ChatWorkspace, WorkspaceChange } from '../shared/library';
import type { ToolInputs, ToolResult } from '../shared/tools';

const fileLimit = 96 * 1024;
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const excludedFromListing = new Set(['.git', 'node_modules', '.venv']);
type Operation = 'list' | 'read' | 'write';

export interface WorkspaceTool {
  kind: 'workspace';
  id: string;
  operation: Operation;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const pathInput = { type: 'string', description: 'Caminho relativo à pasta de trabalho. Use . para a raiz ao listar.' };
const tools: WorkspaceTool[] = [
  { kind: 'workspace', id: 'workspace:list', operation: 'list', name: 'Pasta · Listar',
    description: 'Liste uma pasta por vez. Comece por . se precisar localizar arquivos.',
    inputSchema: { type: 'object', properties: { path: pathInput }, required: ['path'], additionalProperties: false } },
  { kind: 'workspace', id: 'workspace:read', operation: 'read', name: 'Pasta · Ler',
    description: 'Leia um arquivo de texto UTF-8. O conteúdo é devolvido integralmente até 96 KiB.',
    inputSchema: { type: 'object', properties: { path: pathInput }, required: ['path'], additionalProperties: false } },
  { kind: 'workspace', id: 'workspace:write', operation: 'write', name: 'Pasta · Preparar edição',
    description: 'Prepare um arquivo UTF-8 com seu conteúdo completo. Leia o arquivo antes de substituir. Para criar um arquivo novo, informe um caminho inexistente. As edições aguardam o final da resposta.',
    inputSchema: { type: 'object', properties: { path: pathInput, content: { type: 'string' } }, required: ['path', 'content'],
      additionalProperties: false } },
];

export function inside(root: string, path: string) {
  const name = relative(root, path);
  return name === '' || (!isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep));
}

export function workspaceFolder(input: string) {
  const root = realpathSync(input);
  if (!lstatSync(root).isDirectory()) throw new Error('Escolha uma pasta de trabalho.');
  return root;
}

function segments(input: unknown, allowRoot = false): string[] {
  if (input === '.' && allowRoot) return [];
  if (typeof input !== 'string' || !input || input.length > 1500 || isAbsolute(input) || /[\\:\x00-\x1f]/.test(input)) {
    throw new Error('Use um caminho relativo à pasta de trabalho.');
  }
  const parts = input.split('/');
  if (parts.some((part) => !part || part === '..' || part === '.' || part.toLowerCase() === '.git')) {
    throw new Error('Caminho fora da pasta de trabalho ou reservado pelo Git.');
  }
  return parts;
}

function stat(path: string) {
  try { return lstatSync(path); }
  catch (problem) {
    if ((problem as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw problem;
  }
}

function locate(root: string, parts: string[], createDirectories = false) {
  if (workspaceFolder(root) !== root) throw new Error('A pasta de trabalho mudou. Selecione-a novamente.');
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = stat(current);
    if (info?.isSymbolicLink()) throw new Error('Links simbólicos não são acessíveis pela pasta de trabalho.');
    if (index < parts.length - 1 && !info?.isDirectory()) {
      if (info) throw new Error('Um trecho do caminho não é uma pasta.');
      if (createDirectories) mkdirSync(current);
    }
  }
  return current;
}

function fileText(path: string) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1 || info.size > fileLimit) {
    throw new Error('Use um arquivo de texto regular de até 96 KiB.');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== info.ino || opened.dev !== info.dev) {
      throw new Error('O arquivo mudou durante a leitura.');
    }
    const buffer = Buffer.alloc(fileLimit + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, size);
      if (!count) break;
      size += count;
    }
    const text = textDecoder.decode(buffer.subarray(0, size));
    if (size > fileLimit || text.includes('\0')) throw new Error('Use um arquivo de texto de até 96 KiB.');
    return text;
  } finally { closeSync(fd); }
}

function diffText(path: string, before: string | undefined, after: string) {
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const old = lines(before ?? '');
  const fresh = lines(after);
  let start = 0;
  while (start < old.length && start < fresh.length && old[start] === fresh[start]) start++;
  let oldEnd = old.length;
  let newEnd = fresh.length;
  while (oldEnd > start && newEnd > start && old[oldEnd - 1] === fresh[newEnd - 1]) { oldEnd--; newEnd--; }
  const from = Math.max(0, start - 3);
  const context = old.slice(oldEnd, oldEnd + 3);
  const oldCount = oldEnd - from + context.length;
  const newCount = newEnd - from + context.length;
  const format = (prefix: string, text: string) => prefix + text +
    (text.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
  const diff = [
    '--- ' + (before === undefined ? '/dev/null' : 'a/' + path) + '\n', '+++ b/' + path + '\n',
    `@@ -${oldCount ? from + 1 : from},${oldCount} +${newCount ? from + 1 : from},${newCount} @@\n`,
    ...old.slice(from, start).map((line) => format(' ', line)),
    ...old.slice(start, oldEnd).map((line) => format('-', line)),
    ...fresh.slice(start, newEnd).map((line) => format('+', line)),
    ...context.map((line) => format(' ', line)),
  ].join('');
  return diff.length > 16000 ? diff.slice(0, 16000) + '\n[… diff abreviado …]\n' : diff;
}

export function workspaceSession(workspace: ChatWorkspace) {
  const { folder, mode } = workspace;
  let readBytes = 0;
  const reads = new Map<string, string>();
  const staged = new Map<string, { parts: string[]; before?: string; content: string }>();

  function execute(operation: Operation, inputs: ToolInputs) {
    const parts = segments(inputs.path, operation === 'list');
    const path = parts.join('/');
    const target = locate(folder, parts);
    if (operation === 'list') {
      const entries = new Map<string, string>();
      if (stat(target)?.isDirectory()) {
        for (const item of readdirSync(target, { withFileTypes: true })) {
          if (excludedFromListing.has(item.name) || item.isSymbolicLink()) continue;
          entries.set(item.name, item.name + (item.isDirectory() ? '/' : ''));
        }
      } else if (stat(target) || ![...staged.keys()].some((name) => name.startsWith(path + '/'))) {
        throw new Error('Pasta não encontrada.');
      }
      const prefix = path ? path + '/' : '';
      for (const name of staged.keys()) {
        if (!name.startsWith(prefix)) continue;
        const [first, ...rest] = name.slice(prefix.length).split('/');
        entries.set(first, first + (rest.length ? '/' : ''));
      }
      const names = [...entries.values()].sort();
      return names.slice(0, 250).join('\n') + (names.length > 250 ? '\n[… lista abreviada …]' : '');
    }
    if (operation === 'read') {
      const text = staged.get(path)?.content ?? fileText(target);
      const size = Buffer.byteLength(text);
      if (readBytes + size > 180 * 1024) throw new Error('Limite de leitura desta mensagem atingido. Continue em uma nova mensagem.');
      readBytes += size;
      if (!staged.has(path)) reads.set(path, text);
      return text;
    }
    if (mode !== 'edit') throw new Error('O chat está em modo Leitura.');
    const content = inputs.content;
    if (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > fileLimit) {
      throw new Error('Informe conteúdo UTF-8 de até 96 KiB.');
    }
    if (staged.size >= 8 && !staged.has(path)) throw new Error('O limite de oito arquivos por mensagem foi atingido.');
    if ([...staged.keys()].some((name) => name.startsWith(path + '/') || path.startsWith(name + '/'))) {
      throw new Error('Os caminhos das alterações preparadas entram em conflito.');
    }
    const before = staged.has(path) ? staged.get(path)?.before : reads.get(path);
    if (stat(target) && before === undefined) throw new Error('Leia o arquivo antes de substituí-lo.');
    staged.set(path, { parts, before, content });
    return 'Alteração preparada para ' + path + '.';
  }

  return {
    tools: mode === 'edit' ? tools : tools.filter(({ operation }) => operation !== 'write'),
    run(operation: Operation, inputs: ToolInputs): ToolResult {
      try { return { status: 200, body: execute(operation, inputs) }; }
      catch (problem) {
        const error = problem as NodeJS.ErrnoException;
        return { status: 400, body: error.code ? 'Não foi possível acessar o caminho (' + error.code + ').' : error.message };
      }
    },
    apply(): WorkspaceChange[] {
      const changes: WorkspaceChange[] = [];
      for (const [path, { parts, before, content }] of staged) {
        if (before === content) continue;
        try {
          const target = locate(folder, parts, true);
          const info = stat(target);
          if (before === undefined ? !!info : !info || fileText(target) !== before) {
            throw new Error('O arquivo mudou após a leitura. A atualização foi ignorada.');
          }
          const temporary = mkdtempSync(join(dirname(target), '.agentix-'));
          try {
            const file = join(temporary, 'content');
            writeFileSync(file, content, { mode: info ? info.mode & 0o777 : 0o666, flag: 'wx' });
            if (before === undefined) linkSync(file, target);
            else renameSync(file, target);
          } finally { rmSync(temporary, { recursive: true, force: true }); }
          changes.push({ path, kind: before === undefined ? 'created' : 'modified', diff: diffText(path, before, content) });
        } catch (problem) {
          const error = problem as NodeJS.ErrnoException;
          changes.push({ path, kind: 'failed', error: error.code ? 'Falha ao gravar (' + error.code + ').' : error.message });
        }
      }
      return changes;
    },
  };
}
