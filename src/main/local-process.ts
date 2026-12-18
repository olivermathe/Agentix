import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

interface Options {
  cwd: string;
  timeout: number;
  limit: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  stdoutOnly?: boolean;
}

export interface LocalResult {
  output: string;
  exitCode: number | null;
  truncated: boolean;
  error?: string;
  diagnostic?: string;
}

export function runLocal(file: string, args: string[], options: Options): Promise<LocalResult> {
  options.signal?.throwIfAborted();
  const path = [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
    .filter(Boolean).join(delimiter);

  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: options.cwd, env: { ...process.env, ...options.env, PATH: path },
      detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let diagnostic = '';
    let truncated = false;
    let error: string | undefined;
    let forceStop: ReturnType<typeof setTimeout> | undefined;

    function kill(signal: NodeJS.Signals) {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); } catch { /* Process already exited. */ }
    }

    function stop(reason: string) {
      if (error) return;
      error = reason;
      kill('SIGTERM');
      forceStop = setTimeout(() => kill('SIGKILL'), 2000);
    }

    function capture(chunk: string) {
      if (output.length + chunk.length > options.limit) truncated = true;
      output += chunk.slice(0, Math.max(0, options.limit - output.length));
    }

    const timeout = setTimeout(() => stop('Tempo limite excedido.'), options.timeout);
    const abort = () => stop('Execução interrompida.');
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', capture);
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (options.stdoutOnly) diagnostic = (diagnostic + chunk).slice(-4096);
      else capture(chunk);
    });
    child.on('error', (problem) => { error = problem.message; });
    child.on('close', (exitCode) => {
      clearTimeout(timeout);
      if (error && forceStop) kill('SIGKILL');
      clearTimeout(forceStop);
      options.signal?.removeEventListener('abort', abort);
      resolve({ output: output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ''), exitCode, truncated, error, diagnostic: diagnostic || undefined });
    });
  });
}
