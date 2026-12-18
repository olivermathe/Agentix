import { useState } from 'react';
import { ChevronDown, FileDiff, FolderOpen } from 'lucide-react';
import type { ChatWorkspace, WorkspaceAction, WorkspaceChange } from '../shared/library';

export function ChatWorkspaceControls({ workspace, disabled, configure }: {
  workspace?: ChatWorkspace;
  disabled: boolean;
  configure(action: WorkspaceAction): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const folder = workspace?.folder.split(/[/\\]/).filter(Boolean).at(-1) || workspace?.folder;

  async function change(action: WorkspaceAction) {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try { await configure(action); }
    catch (problem) {
      setError(problem instanceof Error ? problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '') :
        'Não foi possível configurar a pasta.');
    } finally { setBusy(false); }
  }

  return <details className="chat-workspace">
    <summary title={workspace?.folder}>
      <FolderOpen size={16}/><span>{folder ?? 'Pasta de trabalho'}</span><ChevronDown size={13}/>
    </summary>
    <div className="chat-workspace-panel">
      <h3>Pasta de trabalho</h3>
      {workspace && <p className="workspace-path">{workspace.folder}</p>}
      {workspace && <div className="actions" role="group" aria-label="Modo da pasta de trabalho">
        <button type="button" className="secondary" aria-pressed={workspace.mode === 'read'} disabled={disabled || busy}
          onClick={() => void change('read')}>Leitura</button>
        <button type="button" className="secondary" aria-pressed={workspace.mode === 'edit'} disabled={disabled || busy}
          onClick={() => void change('edit')}>Edição</button>
      </div>}
      <p>{workspace?.mode === 'edit' ? 'O agente pode criar ou alterar arquivos de texto nesta pasta.' :
        'O agente pode consultar arquivos de texto nesta pasta.'}</p>
      {workspace && <p>Os trechos consultados vão para o modelo do chat.</p>}
      {disabled && <p>Aguarde a resposta para alterar a configuração.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="secondary" disabled={disabled || busy}
          onClick={() => void change('choose')}>{workspace ? 'Trocar pasta' : 'Escolher pasta'}</button>
        {workspace && <button type="button" className="secondary" disabled={disabled || busy}
          onClick={() => void change('clear')}>Remover pasta</button>}
      </div>
    </div>
  </details>;
}

export function WorkspaceChanges({ changes }: { changes: WorkspaceChange[] }) {
  return <section className="workspace-changes" aria-label="Alterações em arquivos">
    <h3><FileDiff size={15}/> Alterações em arquivos</h3>
    {changes.map((change) => change.kind === 'failed' ?
      <p className="error" key={change.path}><strong>{change.path}</strong> · {change.error}</p> :
      <details key={change.path}>
        <summary><code>{change.path}</code><span>{change.kind === 'created' ? 'Criado' : 'Alterado'}</span></summary>
        <pre>{change.diff}</pre>
      </details>)}
  </section>;
}
