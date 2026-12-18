import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { PlannerExecutor, PromptEntry, PromptScope } from '../shared/contracts';
import { planInstructions } from '../shared/plan-prompt';

const steps: Record<PromptEntry['step'], string> = {
  plan: 'Geração do plano',
  revision: 'Revisão do plano',
  'test-suggestions': 'Sugestão de testes',
  implementation: 'Implementação',
};
const statuses: Record<PromptEntry['status'], string> = {
  running: 'Processando no CLI',
  completed: 'CLI concluído',
  failed: 'Falha no CLI',
  interrupted: 'Interrompido',
};
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function PromptHistory({ scope, executor }: { scope: PromptScope; executor?: PlannerExecutor }) {
  const runId = 'runId' in scope ? scope.runId : undefined;
  const cardReference = 'cardReference' in scope ? scope.cardReference : undefined;
  const [entries, setEntries] = useState<PromptEntry[]>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    let active = true;
    let currentRequest = 0;
    setEntries(undefined);
    setError('');
    setSelected('');
    setCopyStatus('');

    async function load() {
      const request = ++currentRequest;
      try {
        const result = await window.agentix.listPrompts(runId ? { runId } : { cardReference: cardReference! });
        if (active && request === currentRequest) { setEntries(result); setError(''); }
      } catch {
        if (active && request === currentRequest) setError('Não foi possível abrir o histórico de prompts.');
      }
    }

    const unsubscribe = window.agentix.subscribePrompts(() => void load());
    void load();
    return () => { active = false; unsubscribe(); };
  }, [runId, cardReference]);

  const selectedEntry = entries?.find((item) => item.id === selected) ?? entries?.[0];

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('Prompt copiado.');
    } catch {
      setCopyStatus('Não foi possível copiar. Selecione o texto para copiar manualmente.');
    }
  }

  return <section className="panel prompt-panel">
    <h2>{runId ? 'Prompts da execução' : 'Prompts do card'}</h2>
    {executor && <details className="prompt-details">
      <summary>Ver instruções usadas para gerar o plano com {executor}</summary>
      <pre className="evidence-output prompt-text">{planInstructions(executor)}</pre>
      <p>Ao gerar o plano, o Agentix acrescenta os dados do card. Nos ajustes, também acrescenta o plano anterior e seu feedback.</p>
    </details>}
    {error && <p className="error" role="alert">{error}</p>}
    {!error && !entries && <p role="status">Carregando histórico…</p>}
    {entries?.length === 0 && <p>Os prompts registrados a partir desta versão aparecem aqui.</p>}
    {selectedEntry && <>
      <label className="prompt-selector">Chamada<select value={selectedEntry.id} onChange={(event) => {
        setSelected(event.target.value);
        setCopyStatus('');
      }}>
        {entries?.map((entry) => <option value={entry.id} key={entry.id}>
          {steps[entry.step]} · Plano v{entry.planVersion} · {date.format(new Date(entry.startedAt))} · {statuses[entry.status]}
        </option>)}
      </select></label>
      <dl className="implementation-meta">
        <dt>Etapa</dt><dd>{steps[selectedEntry.step]}</dd>
        <dt>Executor</dt><dd>{selectedEntry.executor}</dd>
        <dt>Seleção de modelo</dt><dd>{selectedEntry.configuredModel ?? 'Padrão do CLI'}</dd>
        <dt>Status</dt><dd>{statuses[selectedEntry.status]}</dd>
        {selectedEntry.profile && <><dt>Perfil</dt><dd><code>{selectedEntry.profile}</code></dd></>}
        {selectedEntry.branch && <><dt>Branch</dt><dd><code>{selectedEntry.branch}</code></dd></>}
      </dl>
      <div className="heading plan-heading"><h3>Texto enviado ao CLI</h3>
        <button className="secondary" onClick={() => void copy(selectedEntry.text)}><Copy size={16}/> Copiar prompt</button></div>
      <pre className="evidence-output prompt-text">{selectedEntry.text}</pre>
      {copyStatus && <p role="status">{copyStatus}</p>}
      {selectedEntry.outputSchema && <details className="prompt-details">
        <summary>Ver esquema JSON da resposta</summary>
        <pre className="evidence-output prompt-text">{JSON.stringify(JSON.parse(selectedEntry.outputSchema), null, 2)}</pre>
      </details>}
    </>}
  </section>;
}
