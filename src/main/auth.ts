import { runCli } from './cli';
import type { AuthProvider, AuthStatus } from '../shared/contracts';

export const azureResource = '499b84ac-1321-427f-aa17-267ca6975798';

let copilotConnected = false;
const activeLogins = new Map<AuthProvider, AbortController>();

export function authProvider(value: unknown): AuthProvider {
  if (value !== 'azure' && value !== 'kiro' && value !== 'claude' && value !== 'codex' && value !== 'copilot') throw new Error('Integração inválida.');
  return value;
}

export async function checkAuth(provider: AuthProvider, signal?: AbortSignal): Promise<AuthStatus> {
  try {
    if (provider === 'azure') {
      await runCli('az', ['account', 'get-access-token', '--resource', azureResource, '--output', 'none', '--only-show-errors'],
        { timeout: 25000, signal });
    } else if (provider === 'codex') {
      await runCli('codex', ['login', 'status'], { timeout: 15000, signal });
    } else if (provider === 'copilot') {
      await runCli('copilot', ['--version'], { timeout: 15000, signal });
      if (!copilotConnected) return { state: 'check-failed', message: 'Use a sessão do Copilot instalada ou conecte sua conta.' };
    } else if (provider === 'claude') {
      const output = await runCli('claude', ['auth', 'status'], { timeout: 15000, signal });
      const { loggedIn } = JSON.parse(output) as { loggedIn?: boolean };
      if (loggedIn !== true) return { state: 'sign-in-required' };
    } else {
      const status = await runCli('kiro-cli', ['whoami'], { timeout: 15000, signal });
      if (/not logged in|not authenticated/i.test(status)) return { state: 'sign-in-required' };
    }
    return { state: 'connected' };
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : '';
    if (message.startsWith('Não foi possível iniciar')) return { state: 'unavailable' };
    if (message.startsWith('Sessão de')) return { state: 'sign-in-required' };
    return { state: 'check-failed' };
  }
}

export async function startLogin(provider: AuthProvider): Promise<AuthStatus> {
  if (activeLogins.has(provider)) return { state: 'check-failed', message: 'Já existe uma conexão em andamento.' };
  const controller = new AbortController();
  activeLogins.set(provider, controller);
  const { signal } = controller;
  try {
    const current = await checkAuth(provider, signal);
    signal.throwIfAborted();
    if (current.state === 'connected' || current.state === 'unavailable') return current;
    if (provider === 'azure') {
      await runCli('az', ['login', '--allow-no-subscriptions', '--output', 'none'], {
        timeout: 300000, signal, env: { AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off' },
      });
    } else if (provider === 'codex') {
      await runCli('codex', ['login'], { timeout: 300000, signal });
    } else if (provider === 'copilot') {
      await runCli('copilot', ['login', '--web-flow'], { timeout: 300000, signal });
      copilotConnected = true;
    } else if (provider === 'claude') {
      await runCli('claude', ['auth', 'login'], { timeout: 300000, signal });
    } else {
      await runCli('kiro-cli', ['login'], { timeout: 300000, signal });
    }
    const result = await checkAuth(provider, signal);
    signal.throwIfAborted();
    return result;
  } catch {
    return {
      state: 'sign-in-required',
      message: signal.aborted ? 'Conexão cancelada.' : 'O login não foi concluído. Confira o navegador e tente novamente.',
    };
  } finally {
    activeLogins.delete(provider);
  }
}

export function cancelLogin(provider: AuthProvider) {
  activeLogins.get(provider)?.abort();
}

export function cancelAllLogins() {
  for (const controller of activeLogins.values()) controller.abort();
}
