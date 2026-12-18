import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

type Fields = Record<string, string | number | boolean | null | undefined>;
type WriteLog = (event: string, fields?: Fields) => void;
const logScope = new AsyncLocalStorage<WriteLog>();

export function executionLogFolder(chatId: string) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(chatId)) throw new Error('Conversa inválida.');
  return join(app.getPath('userData'), 'debug-logs', chatId);
}

function redact(text: string) {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\b(Bearer|Basic)\s+[\w+./=~-]+/gi, '$1 [oculto]')
    .replace(/((?:access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, '$1[oculto]')
    .replace(/\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{12,})\b/g, '[oculto]')
    .slice(0, 12000);
}

export function executionLogger() {
  return logScope.getStore();
}

export async function recordExecution<T>(chatId: string, executor: string, action: () => Promise<T>, onLogError: () => void) {
  let fd: number;
  try {
    const folder = executionLogFolder(chatId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const name = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.jsonl';
    fd = openSync(join(folder, name), 'wx', 0o600);
  } catch {
    onLogError();
    return action();
  }
  let bytes = 0;
  let failed = false;
  let closed = false;
  const write: WriteLog = (event, fields) => {
    if (closed || failed || bytes >= 512_000) return;
    const details = Object.fromEntries(Object.entries(fields ?? {}).map(([key, value]) =>
      [key, typeof value === 'string' ? redact(value) : value]));
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...details }) + '\n';
    try { bytes += writeSync(fd, line); }
    catch { failed = true; onLogError(); }
  };

  return logScope.run(write, async () => {
    write('execution.started', { executor });
    try {
      const result = await action();
      write('execution.finished', { status: 'success' });
      return result;
    } catch (error) {
      write('execution.finished', { status: 'error', message: error instanceof Error ? error.message : 'Falha na execução.' });
      throw error;
    } finally {
      closed = true;
      try { closeSync(fd); } catch { if (!failed) onLogError(); }
    }
  });
}
