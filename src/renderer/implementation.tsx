import { useState, type FormEvent } from 'react';
import { FolderOpen } from 'lucide-react';
import { implementationIsActive, type Command, type Implementation, type Run, type TestSuggestion } from '../shared/contracts';

export const implementationLabels: Record<Implementation['status'], string> = {
  preparing: 'Preparando checkout',
  coding: 'Implementando',
  testing: 'Executando verificações locais',
  completed: 'Implementação local concluída',
  failed: 'Implementação com pendências',
  interrupted: 'Implementação interrompida',
};

interface Props {
  run: Run;
  busy: boolean;
  checkoutRoot?: string;
  dispatch(command: Command): Promise<unknown>;
}

export function ImplementationPanel({ run, busy, checkoutRoot, dispatch }: Props) {
  const attempts = run.implementations ?? [];
  const latest = attempts.at(-1);
  const [selected, setSelected] = useState('');
  const [repository, setRepository] = useState(latest?.repository ?? '');
  const [commands, setCommands] = useState(latest?.commands.join('\n') ?? '');
  const [pickerError, setPickerError] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<TestSuggestion>();
  const disabled = busy || suggesting;
  const attempt = attempts.find(({ id }) => id === selected) ?? latest;
  const active = implementationIsActive(latest?.status);
  const plan = run.plans.at(-1);
  const canStart = !!run.source && run.stage === 'approved' && !!plan && !active && latest?.status !== 'completed';

  function changeRepository(path: string) {
    setRepository(path);
    setSuggestion(undefined);
    setCommands('');
    setPickerError('');
  }

  async function requestSuggestions(path: string) {
    if (!path.trim()) { setPickerError('Selecione o repositório antes de sugerir comandos.'); return; }
    setSuggesting(true);
    setSuggestion(undefined);
    setPickerError('');
    try {
      const result = await window.agentix.suggestTests(run.id, path.trim());
      setSuggestion(result);
      setCommands(result.commands.join('\n'));
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : 'Não foi possível sugerir os comandos.';
      setPickerError(message.replace(/^Error invoking remote method 'agentix:suggest-tests': Error: /, ''));
    } finally {
      setSuggesting(false);
    }
  }

  async function chooseRepository() {
    try {
      setPickerError('');
      const path = await window.agentix.chooseDirectory('repository');
      if (!path || path === repository) return;
      changeRepository(path);
      await requestSuggestions(path);
    } catch {
      setPickerError('Não foi possível abrir o seletor. Você pode colar o caminho da pasta.');
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canStart || !plan || disabled) return;
    const lines = commands.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) { setPickerError('Informe pelo menos um comando de verificação local.'); return; }
    setPickerError('');
    setSelected('');
    void dispatch({ type: 'implement', id: run.id, version: plan.version, repository: repository.trim(), commands: lines });
  }

  return <>
    <section className="panel implementation">
      <div className="heading plan-heading"><h2>Implementação local</h2>
        {attempts.length > 1 && <label className="version">Tentativa<select value={attempt?.id ?? ''} onChange={(event) => setSelected(event.target.value)}>
          {attempts.map((item, index) => <option key={item.id} value={item.id}>{index + 1} · {implementationLabels[item.status]}</option>)}
        </select></label>}
      </div>
      {attempt && <>
        <p role="status"><strong>{implementationLabels[attempt.status]}</strong></p>
        <dl className="implementation-meta">
          <dt>Plano</dt><dd>v{attempt.planVersion} · {run.executor}</dd>
          <dt>Branch</dt><dd><code>{attempt.branch}</code></dd>
          {attempt.baseCommit && <><dt>Base</dt><dd>{attempt.baseSource} · <code>{attempt.baseCommit.slice(0, 12)}</code></dd></>}
          {attempt.checkout && <><dt>Checkout</dt><dd><code>{attempt.checkout}</code></dd></>}
        </dl>
        {attempt.error && <p className="error" role="alert">{attempt.error}</p>}
      </>}
      {active && <button className="secondary" disabled={busy} onClick={() => void dispatch({ type: 'cancelImplementation', id: run.id })}>Cancelar implementação</button>}
      {canStart ? <form onSubmit={start}>
        <strong>Plano aprovado v{plan?.version} · {run.executor}</strong>
        <p>O Agentix cria uma feature a partir de <code>main</code> em uma cópia isolada.</p>
        <label htmlFor="implementation-repository">Repositório local</label>
        <div className="repository-picker">
          <input id="implementation-repository" value={repository} onChange={(event) => changeRepository(event.target.value)}
            placeholder="/caminho/do/repositorio" required disabled={disabled}/>
          <button type="button" className="secondary" disabled={disabled} onClick={() => void chooseRepository()}><FolderOpen size={16}/> Selecionar pasta</button>
        </div>
        <small>Destino dos checkouts: {checkoutRoot ? <code>{checkoutRoot}</code> : 'pasta de dados do Agentix'}.</small>
        <div className="actions">
          <button type="button" className="secondary" disabled={disabled || !repository.trim()} onClick={() => void requestSuggestions(repository)}>
            Sugerir testes com {run.executor}
          </button>
        </div>
        {suggesting && <p role="status">Analisando os manifestos versionados e o plano aprovado…</p>}
        {suggestion && <p className="suggestion-note">{suggestion.notes || 'Sugestão pronta para revisar.'}
          {' '}Base local <code>{suggestion.ref.replace(/^refs\/(remotes\/|heads\/)/, '')}@{suggestion.commit.slice(0, 8)}</code>.
        </p>}
        <label>Comandos de teste local<textarea value={commands} onChange={(event) => setCommands(event.target.value)}
          placeholder={'npm ci\nnpm test'} rows={4} maxLength={4007} required disabled={disabled}/>
          <small>Revise ou edite os comandos, um por linha. Eles rodam no checkout isolado após a implementação.</small>
        </label>
        {pickerError && <p role="alert" className="error">{pickerError}</p>}
        <div className="actions"><button className="primary" disabled={disabled}>{latest ? 'Iniciar nova tentativa' : 'Iniciar implementação'}</button></div>
      </form> : !attempt && <p>Aprove um plano de um card real para abrir a implementação local.</p>}
    </section>

    {attempt && <div className="implementation-evidence">
      <section className="panel"><h2>Diff da feature</h2>
        {attempt.diff ? <pre className="evidence-output">{attempt.diff}</pre> : <p>Sem alterações registradas até agora.</p>}
        {attempt.diffTruncated && <p>O diff foi abreviado. O diff completo pode ser consultado no checkout informado acima.</p>}
      </section>
      <section className="panel"><h2>Testes locais</h2>
        {attempt.commands.map((command, index) => {
          const test = attempt.tests[index];
          const result = !test ? (implementationIsActive(attempt.status) ? 'Aguardando execução' : 'Não executado') : test.error || test.exitCode !== 0 ? 'Falhou' : 'Passou';
          return <article className="event" key={index}>
            <div className="test-heading"><code>{command}</code><span className={`status ${test ? (result === 'Passou' ? 'staff' : 'approval') : 'approved'}`}>{result}</span></div>
            {test && <>
              <p>{test.error ?? (test.exitCode === null ? 'Processo interrompido' : `Código de saída ${test.exitCode}`)}</p>
              {test.output && <pre className="evidence-output">{test.output}</pre>}
              {test.truncated && <p>Saída abreviada.</p>}
            </>}
          </article>;
        })}
      </section>
    </div>}
  </>;
}
