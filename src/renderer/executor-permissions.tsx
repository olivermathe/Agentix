import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { Executor } from '../shared/contracts';
import { allowsNativeTools, type NativeToolPermissions } from '../shared/library';

export function ExecutorPermissions({ executor, permissions, debugMode, disabled, configure, configureDebug, openDebugLogs }: {
  executor: Executor;
  permissions?: NativeToolPermissions;
  debugMode?: boolean;
  disabled: boolean;
  configure(executor: Executor, allowed: boolean): Promise<void>;
  configureDebug(enabled: boolean): Promise<void>;
  openDebugLogs(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ executor: Executor; text: string }>();

  async function update(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try { await action(); }
    catch (problem) {
      const text = problem instanceof Error ? problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') :
        'Não foi possível concluir a operação.';
      setError({ executor, text });
    } finally { setBusy(false); }
  }

  return <details className="chat-workspace executor-permissions">
    <summary title="Permissões do executor"><ShieldCheck size={16}/><span>Permissões</span></summary>
    <div className="chat-workspace-panel">
      <h3>Permissões do {executor}</h3>
      <label className="executor-native-toggle">
        <input type="checkbox" checked={allowsNativeTools(executor, permissions)} disabled={disabled || busy}
          onChange={(event) => { const checked = event.target.checked; void update(() => configure(executor, checked)); }}/>
        Gerar anexos
      </label>
      <p>{executor === 'Codex'
        ? 'Permite ao Codex gerar arquivos e imagens com as ferramentas que o executor e sua conta disponibilizam.'
        : 'Permite ao executor criar arquivos de texto como SVG e HTML em uma pasta temporária e anexá-los à conversa.'}</p>
      <p>Agentes delegados herdam esta permissão e a pasta de trabalho da conversa.</p>
      <label className="executor-native-toggle">
        <input type="checkbox" checked={debugMode === true} disabled={disabled || busy}
          onChange={(event) => { const checked = event.target.checked; void update(() => configureDebug(checked)); }}/>
        Debug mode
      </label>
      <p>Salva a atividade e os diagnósticos do executor localmente para esta conversa.</p>
      <button type="button" className="secondary" disabled={busy} onClick={() => void update(openDebugLogs)}>Abrir pasta de logs</button>
      {error?.executor === executor && <p className="error" role="alert">{error.text}</p>}
    </div>
  </details>;
}
