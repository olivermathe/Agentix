import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import type { Command } from '../shared/contracts';

export function CheckoutSettings({ saved, busy, dispatch }: {
  saved?: string;
  busy: boolean;
  dispatch(command: Command): Promise<unknown>;
}) {
  const [path, setPath] = useState(saved ?? '');
  const [error, setError] = useState('');
  useEffect(() => setPath(saved ?? ''), [saved]);

  async function choose() {
    try {
      setError('');
      const selected = await window.agentix.chooseDirectory('checkouts');
      if (selected) setPath(selected);
    } catch {
      setError('Não foi possível abrir o seletor de pastas.');
    }
  }

  return <section className="checkout-settings">
    <h2>Checkouts de implementação</h2>
    <p>O Agentix cria uma pasta por tentativa dentro deste diretório.</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      void dispatch({ type: 'checkoutRoot', path: path.trim() });
    }}>
      <div className="repository-picker">
        <input aria-label="Pasta de checkouts" value={path} required disabled={busy}
          placeholder="Pasta de dados do Agentix" onChange={(event) => setPath(event.target.value)}/>
        <button type="button" className="secondary" disabled={busy} onClick={() => void choose()}><FolderOpen size={16}/> Selecionar pasta</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={busy || !path.trim() || path === saved}>Salvar pasta de checkouts</button>
        {saved && <button type="button" className="secondary" disabled={busy} onClick={() => void dispatch({ type: 'checkoutRoot' })}>Restaurar pasta padrão</button>}
      </div>
      {saved && <small>Pasta ativa: <code>{saved}</code></small>}
    </form>
  </section>;
}
