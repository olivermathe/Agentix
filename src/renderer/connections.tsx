import { useEffect, useState } from 'react';
import type { AuthProvider, AuthStatus } from '../shared/contracts';

const labels = { azure: 'Azure DevOps', kiro: 'Kiro', claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot' };
const statuses = {
  connected: 'Sessão ativa',
  'sign-in-required': 'Login necessário',
  unavailable: 'CLI indisponível',
  'check-failed': 'Não foi possível verificar a sessão',
};

function Connection({ provider, refreshKey }: { provider: AuthProvider; refreshKey?: string }) {
  const [status, setStatus] = useState<AuthStatus>();
  const [pending, setPending] = useState<'check' | 'login' | 'cancel' | undefined>('check');
  const name = labels[provider];

  useEffect(() => {
    let current = true;
    setPending('check');
    window.agentix.checkAuth(provider)
      .then((result) => { if (current) setStatus(result); })
      .catch(() => { if (current) setStatus({ state: 'check-failed' }); })
      .finally(() => { if (current) setPending(undefined); });
    return () => { current = false; };
  }, [provider, refreshKey]);

  async function connect() {
    setPending('login');
    try {
      setStatus(await window.agentix.startLogin(provider));
    } catch {
      setStatus({ state: 'check-failed', message: 'Não foi possível iniciar o login.' });
    } finally {
      setPending(undefined);
    }
  }

  function cancel() {
    setPending('cancel');
    void window.agentix.cancelLogin(provider).catch(() => setPending('login'));
  }

  return <div className="connection">
    <div>
      <strong>{name}</strong>
      <p role="status">{pending === 'check' ? 'Verificando sessão…' :
        pending === 'login' ? 'Conclua o login no navegador com sua conta de trabalho.' :
        pending === 'cancel' ? 'Cancelando…' :
        status?.message ?? (status && statuses[status.state])}</p>
    </div>
    {pending === 'login' && <button type="button" className="secondary" onClick={cancel}>Cancelar login de {name}</button>}
    {!pending && status?.state !== 'connected' && <button type="button" className="secondary" onClick={() => void connect()}>
      Conectar {name}
    </button>}
  </div>;
}

export function Connections({
  providers = ['azure', 'kiro', 'claude'], refreshKey,
}: { providers?: readonly AuthProvider[]; refreshKey?: string }) {
  return <div className="connections" aria-label="Conexões">
    {providers.map((provider) =>
      <Connection provider={provider} refreshKey={refreshKey} key={provider}/>)}
  </div>;
}
