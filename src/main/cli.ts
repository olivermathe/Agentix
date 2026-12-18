import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { cliEventUsage, copilotSessionUsage, usageRecorder } from './token-usage';
import { executionLogger } from './execution-log';
import type { PromptObserver } from './prompt-history';

interface CliOptions {
  cwd?: string;
  input?: string;
  timeout: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  observePrompt?: PromptObserver;
  observeStdout?: (chunk: string) => void;
}

type Cli = 'az' | 'kiro-cli' | 'claude' | 'codex' | 'copilot';

export class CliTimeoutError extends Error {}

export async function runCli(file: Cli, args: string[], options: CliOptions): Promise<string> {
  if (options.signal?.aborted) throw new Error('Operação cancelada.');
  const flag = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const finish = options.input === undefined ? undefined : options.observePrompt?.({
    text: options.input, profile: flag('--agent'), outputSchema: flag('--json-schema'), configuredModel: flag('--model'),
  });
  const record = file === 'az' ? undefined : usageRecorder();
  const usageFile = record && file === 'copilot' && options.cwd ? join(options.cwd, `usage-${randomUUID()}.json`) : undefined;
  let usage: ReturnType<typeof cliEventUsage>;
  let output: string;
  try {
    output = await spawnCli(file, usageFile ? [...args, '--usage-output-file', usageFile] : args, options,
      record && (file === 'claude' || file === 'codex') ? event => { usage = cliEventUsage(file, event) ?? usage; } : undefined);
  } catch (error) {
    finish?.(options.signal?.aborted ? 'interrupted' : 'failed');
    throw error;
  } finally {
    if (usageFile) {
      try { usage = copilotSessionUsage(JSON.parse(await readFile(usageFile, 'utf8'))); }
      catch { /* Usage is optional. */ }
      await rm(usageFile, { force: true }).catch(() => undefined);
    }
    record?.(usage);
  }
  finish?.('completed');
  return output;
}

function spawnCli(file: Cli, args: string[], options: CliOptions, onEvent?: (event: Record<string, unknown>) => void): Promise<string> {
  const path = [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
    .filter(Boolean).join(delimiter);

  return new Promise((resolve, reject) => {
    const log = file === 'az' ? undefined : executionLogger();
    const started = Date.now();
    log?.('cli.started', { cli: file });
    const child = spawn(file, args, { cwd: options.cwd, env: { ...process.env, ...options.env, PATH: path } });
    let output = '';
    let diagnostic = '';
    let failure: Error | undefined;
    let eventBuffer = '';
    let modelError = '';
    let structured = false;

    function readEvent(line: string) {
      try {
        const event = JSON.parse(line);
        if (!event || typeof event !== 'object') return;
        structured = true;
        onEvent?.(event);
        if (event.type === 'error' || (event.type === 'result' && event.is_error) || event.type === 'turn.failed') {
          const message = event.message ?? event.error?.message ?? event.result;
          if (typeof message === 'string') modelError = message.slice(-12000);
          else if (Array.isArray(event.errors)) modelError = event.errors.filter((item: unknown) => typeof item === 'string').join('\n').slice(-12000);
        }
      } catch { /* Non-JSON model output. */ }
    }
    let forceStop: ReturnType<typeof setTimeout> | undefined;

    function stop(error: Error) {
      if (failure) return;
      failure = error;
      child.kill();
      forceStop = setTimeout(() => child.kill('SIGKILL'), 2000);
    }

    const timer = setTimeout(() => stop(new CliTimeoutError(`${file} excedeu o tempo de espera.`)), options.timeout);
    const abort = () => stop(new Error('Operação cancelada.'));
    options.signal?.addEventListener('abort', abort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (failure) return;
      if (log || onEvent) {
        const lines = (eventBuffer + chunk).split('\n');
        eventBuffer = (lines.pop() ?? '').slice(-128000);
        for (const line of lines) readEvent(line);
      }
      if (options.observeStdout) {
        options.observeStdout(chunk);
        output = (output + chunk).slice(-4096);
        return;
      }
      output += chunk;
      if (output.length > 512_000) stop(new Error(`Resposta de ${file} acima do limite.`));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(log ? -12000 : -4096); });
    child.stdin.on('error', () => { /* The exit status handles early termination. */ });
    child.stdin.end(options.input);

    child.on('error', (error) => {
      log?.('cli.spawn_error', { cli: file, message: error.message });
      options.signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      reject(new Error(`Não foi possível iniciar ${file}. Confirme a instalação e o PATH.`));
    });
    child.on('close', (code, terminationSignal) => {
      const cliOutput = diagnostic + '\n' + output;
      const limitNotice = /\bYou(?:['’]ve| have) hit your [\w -]{1,35}limit(?:[ \t]*[·.:-][ \t]*resets[ \t]+(\d{1,2}:\d{2}(?:[ \t]*[ap]m)?(?:[ \t]*\([a-zA-Z_+/-]{1,60}\))?))?/i.exec(cliOutput);
      const quotaExceeded = file === 'claude' && code === 1 && !!(limitNotice || /\busage_limit_reached\b/i.test(cliOutput));
      if (eventBuffer) readEvent(eventBuffer);
      if (log) {
        log('cli.finished', {
          cli: file, code, signal: terminationSignal, durationMs: Date.now() - started,
          message: failure?.message, stderr: diagnostic || undefined,
          modelError: modelError || (quotaExceeded ? limitNotice?.[0] ?? 'usage_limit_reached' : undefined) || (code !== 0 && !structured ? output.split('\n')
            .filter(line => /^(error|fatal|failed|permission denied|not logged in|unauthorized)\b/i.test(line.trim()))
            .join('\n').slice(-4096) || undefined : undefined),
        });
      }
      options.signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      clearTimeout(forceStop);
      if (failure) { reject(failure); return; }
      if (code === 0) { resolve(output.trim()); return; }
      if (quotaExceeded) {
        reject(new Error(limitNotice?.[1]
          ? `O Claude Code atingiu o limite de uso. A renovação informada é ${limitNotice[1]}.`
          : 'O Claude Code atingiu o limite de uso. Confira o horário de renovação no Claude.'));
        return;
      }

      if (file !== 'az' && /context (?:window|length).{0,40}(?:exceeded|too (?:large|long))|maximum context length|prompt is too long|context_length_exceeded/i
          .test(diagnostic + output)) {
        reject(new Error('O histórico ultrapassou o limite de contexto deste executor. Você pode tentar outro modelo na mesma conversa.'));
        return;
      }
      const login = /not logged in|not authenticated|no authentication information found|az login|kiro-cli login|claude auth login|"loggedIn"\s*:\s*false|please run \/login|codex login|copilot login|authentication required|expired token|interaction_required|reauthentication/i
        .test(diagnostic + output);
      const connection = { az: 'Azure DevOps', 'kiro-cli': 'Kiro', claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot' }[file];
      reject(new Error(login
        ? `Sessão de ${connection} indisponível. Confira a autenticação em Conexões e tente novamente.`
        : `${file} terminou com erro (${code ?? 'interrompido'}). Confira a sessão e as permissões do CLI.`));
    });
  });
}
