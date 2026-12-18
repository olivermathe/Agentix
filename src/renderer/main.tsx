import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowLeft, CheckCircle2, Code2, Inbox, Layers3, Moon, Plus, Settings, ShieldCheck, Sun, Users } from 'lucide-react';
import { executors, implementationIsActive, plannerAuth, plannerExecutors, type PlannerExecutor, type AzureCard, type Command, type DesktopApi, type Executor, type Run, type State } from '../shared/contracts';
import { Connections } from './connections';
import { LibraryApp } from './library-app';
import { CheckoutSettings } from './checkout-settings';
import { PromptHistory } from './prompts';
import { implementationLabels, ImplementationPanel } from './implementation';
import encaixe from '../../assets/agentix.png';
import './style.css';

declare global { interface Window { agentix: DesktopApi } }

const sections = [
  { label: 'Execuções', icon: Activity },
  { label: 'Caixa de entrada', icon: Inbox },
  { label: 'Agentes', icon: Users },
  { label: 'Workflows', icon: Layers3 },
  { label: 'Configurações', icon: Settings },
] as const;

const labels = { approval: 'Aguardando aprovação', approved: 'Plano aprovado', qa: 'Testando em QA', staff: 'Pronto para Staff' };
const roles = [
  { title: 'Desenvolvedor', detail: 'Interpreta, implementa e testa cards.', status: 'Planejamento disponível', icon: Code2 },
  { title: 'Staff', detail: 'Revisa pull requests e registra evidências.', status: 'Planejado', icon: Users },
  { title: 'QA', detail: 'Valida critérios de aceite e versões implantadas.', status: 'Planejado', icon: ShieldCheck },
];

function LegacyApp() {
  const [state, setState] = useState<State>();
  const [page, setPage] = useState<typeof sections[number]['label']>('Execuções');
  const [selected, setSelected] = useState('');
  const [tab, setTab] = useState('Plano');
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<'azure' | 'demo'>('azure');
  const [reference, setReference] = useState('');
  const [executor, setExecutor] = useState<PlannerExecutor>('Kiro');
  const [preview, setPreview] = useState<AzureCard>();
  const [progress, setProgress] = useState('');
  const [revising, setRevising] = useState(false);
  const [history, setHistory] = useState<number>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsubscribe = window.agentix.subscribe(setState);
    window.agentix.read().then(setState).catch((problem: Error) => setError(problem.message));
    return unsubscribe;
  }, []);
  useEffect(() => { if (state) document.documentElement.dataset.theme = state.theme; }, [state?.theme]);

  async function dispatch(command: Command) {
    setBusy(true);
    if (command.type === 'startAzure' || command.type === 'revise') setProgress('Preparando o plano…');
    setError('');
    try {
      const next = await window.agentix.dispatch(command);
      setState(next);
      return next;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message.replace(/^Error invoking remote method 'agentix:dispatch': Error: /, '') : 'Não foi possível executar a ação.');
    } finally {
      setProgress('');
      setBusy(false);
    }
  }

  function openRun(run: Run) {
    setSelected(run.id);
    setTab('Plano');
    setRevising(false);
    setHistory(undefined);
    setCreating(false);
    setError('');
  }

  async function submitRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = await dispatch({ type: 'start', card: String(form.get('card')), title: String(form.get('title')), executor: form.get('executor') as Executor });
    if (next) openRun(next.runs[0]);
  }

  async function previewAzureCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPreview(undefined);
    setBusy(true);
    setProgress('Consultando o Azure DevOps…');
    try {
      setPreview(await window.agentix.previewCard(reference));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message.replace(/^Error invoking remote method 'agentix:preview-card': Error: /, '') : 'Erro ao consultar o card.');
    } finally {
      setProgress('');
      setBusy(false);
    }
  }

  function changeMode(value: 'azure' | 'demo') {
    setMode(value);
    setPreview(undefined);
    setError('');
  }

  async function startAzureRun() {
    if (!preview) return;
    const next = await dispatch({ type: 'startAzure', reference: preview.url, revision: preview.revision, executor });
    if (next) openRun(next.runs[0]);
  }

  if (!state) return <main className="loading" role="status">{error || 'Abrindo Agentix…'}</main>;

  const pending = state.runs.filter((run) => run.stage === 'approval');
  const run = state.runs.find(({ id }) => id === selected);
  const currentPlan = run?.plans.at(-1);
  const implementation = run?.implementations?.at(-1);
  const connectionError = error || implementation?.error || '';
  const plan = run?.plans.find(({ version }) => version === history) ?? currentPlan;
  const planSections = [
    { title: 'Riscos e dependências', items: plan?.risks },
    { title: 'Verificações locais', items: plan?.localTests },
    { title: 'Validação em QA', items: plan?.qaTests },
    { title: 'Perguntas em aberto', items: plan?.questions },
  ];
  const isCurrentApproval = run?.stage === 'approval' && plan?.version === currentPlan?.version;

  function renderInbox() {
    return pending.length ? pending.map((item) => <article className="inbox-item" key={item.id}>
      <span className="eyebrow">CARD #{item.card}</span>
      <h3>Plano v{item.plans.at(-1)?.version} pronto para revisão</h3>
      <p>{item.title}</p>
      <button className="secondary" onClick={() => openRun(item)}>Revisar plano</button>
    </article>) : <p>Nenhuma decisão pendente.</p>;
  }

  return <>
    <header className="titlebar"><span className="brand"><img src={encaixe} alt="" width="26" height="26" />Agentix</span><div className="theme" role="group" aria-label="Tema">
      <button disabled={busy} aria-pressed={state.theme === 'light'} onClick={() => void dispatch({ type: 'theme', theme: 'light' })}><Sun size={15}/> Claro</button>
      <button disabled={busy} aria-pressed={state.theme === 'dark'} onClick={() => void dispatch({ type: 'theme', theme: 'dark' })}><Moon size={15}/> Escuro</button>
    </div></header>
    <div className="shell">
      <aside className="sidebar">
        <nav>{sections.map(({ label, icon: Icon }) => <button key={label} disabled={busy} aria-current={page === label ? 'page' : undefined} onClick={() => {
          setPage(label); setSelected(''); setCreating(false); setError('');
        }}><Icon size={18}/>{label}{label === 'Caixa de entrada' && pending.length > 0 && <span className="count">{pending.length}</span>}</button>)}</nav>
        <div className="mode"><span/>Execução local</div>
      </aside>
      <main className="main">
        {error && <div className="error" role="alert">{error}</div>}
        {progress && <div className="progress" role="status">{progress}</div>}
        {creating ? <section className="form-panel panel">
          <h1>Nova execução</h1>
          <div className="tabs" role="group" aria-label="Origem do card">
            <button disabled={busy} aria-pressed={mode === 'azure'} onClick={() => changeMode('azure')}>Azure DevOps</button>
            <button disabled={busy} aria-pressed={mode === 'demo'} onClick={() => changeMode('demo')}>Demonstração</button>
          </div>
          {mode === 'azure' ? <>
            <Connections providers={['azure', plannerAuth[executor]]} refreshKey={error}/>
            <form onSubmit={previewAzureCard}>
              <label>Card do Azure Boards<input value={reference} onChange={(event) => { setReference(event.target.value); setPreview(undefined); }}
                placeholder="ID de Projetos ou link completo do card" required maxLength={400} disabled={busy}/></label>
              <label>Executor<select value={executor} disabled={busy} onChange={(event) => {
                setExecutor(event.target.value as PlannerExecutor);
                setError('');
              }}>{plannerExecutors.map((option) => <option key={option}>{option}</option>)}</select></label>
              <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => { setCreating(false); setError(''); }}>Cancelar</button>
                <button className="secondary" disabled={busy}>Buscar card</button></div>
            </form>
            {preview && <article className="azure-preview">
              <span className="eyebrow">{preview.organization} / {preview.project} · REVISÃO {preview.revision}</span>
              <h2>#{preview.id} · {preview.title}</h2><p>{preview.type} · {preview.status}</p>
              {preview.description && <details><summary>Descrição do card</summary><p>{preview.description}</p></details>}
              {preview.acceptance && <details><summary>Critérios de aceite</summary><p>{preview.acceptance}</p></details>}
              {preview.reproSteps && <details><summary>Passos de reprodução</summary><p>{preview.reproSteps}</p></details>}
              <p>{executor} recebe os campos acima para gerar o plano.</p>
              <button className="primary" disabled={busy} onClick={() => void startAzureRun()}>Gerar plano com {executor}</button>
              <details className="card-prompts">
                <summary>Ver prompt-base e histórico do card</summary>
                <PromptHistory scope={{ cardReference: preview.url }} executor={executor}/>
              </details>
            </article>}
          </> : <form onSubmit={submitRun}>
            <label>Card de exemplo<input name="card" placeholder="ID do card" required /></label>
            <label>Título do card<input name="title" placeholder="Ex. Ajustar consumo de eventos" required maxLength={120}/></label>
            <label>Executor<select name="executor">{executors.map((executor) => <option key={executor}>{executor}</option>)}</select></label>
            <div className="actions"><button type="button" className="secondary" onClick={() => { setCreating(false); setError(''); }}>Cancelar</button>
              <button className="primary" disabled={busy}>Gerar plano simulado</button></div>
          </form>}
        </section> : run && plan ? <>
          <button className="back" disabled={busy} onClick={() => { setSelected(''); setError(''); }}><ArrowLeft size={16}/> Voltar</button>
          <div className="heading"><div><h1>#{run.card} · {run.title}</h1><p>Desenvolvedor · {run.executor} · {run.source ? run.source.project + " · revisão " + (plan.cardRevision ?? run.source.revision) : "Demonstração"}</p></div><span className={`status ${run.stage}`}>{implementation ? implementationLabels[implementation.status] : labels[run.stage]}</span></div>
          <div className="execution-toolbar" aria-label="Ações da execução">
            <div className="tabs" aria-label="Detalhes da execução">{['Plano', 'Atividade', 'Evidências', 'Prompts'].map((name) =>
              <button key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}</div>
            <div className="actions">
              {isCurrentApproval && <>
                <button className="secondary" disabled={busy} onClick={() => { setTab('Plano'); setRevising(true); }}>Solicitar ajustes</button>
                <button className="primary" disabled={busy || revising} onClick={() => void dispatch({ type: 'approve', id: run.id, version: plan.version })}>
                  Aprovar plano v{plan.version}
                </button>
              </>}
              {run.source && run.stage === 'approved' && <button className="primary" onClick={() => setTab('Evidências')}>
                {implementation ? 'Ver implementação' : 'Iniciar implementação'}
              </button>}
              {implementationIsActive(implementation?.status) && <button className="secondary" disabled={busy}
                onClick={() => void dispatch({ type: 'cancelImplementation', id: run.id })}>Cancelar implementação</button>}
            </div>
          </div>
          <ol className="timeline">{['Card', 'Plano', 'Código', 'PR', 'Deploy QA', 'Testes QA', 'Staff'].map((step, index) => {
            const current = { approval: 1, approved: implementation ? 2 : 1, qa: 5, staff: 6 }[run.stage];
            return <li key={step} className={index <= current ? 'reached' : ''} aria-current={index === current ? 'step' : undefined}><span/>{step}</li>;
          })}</ol>
          {connectionError.includes('Sessão de Claude Code') && <Connections providers={['claude']} refreshKey={connectionError}/>}
          {connectionError.includes('Sessão de Kiro') && <Connections providers={['kiro']} refreshKey={connectionError}/>}
          {connectionError.includes('Sessão de Azure DevOps') && <Connections providers={['azure']} refreshKey={connectionError}/>}
          {tab === 'Plano' ? <section className="panel"><div className="heading plan-heading"><h2>Plano v{plan.version}</h2>
            {run.plans.length > 1 && <label className="version">Versão <select value={plan.version} onChange={(event) => { setHistory(Number(event.target.value)); setRevising(false); }}>
              {run.plans.map(({ version }) => <option value={version} key={version}>v{version}</option>)}</select></label>}</div>
            <ul className="plan">{plan.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
            {planSections.map(({ title, items }) => items?.length ? <section className="plan-section" key={title}>
              <h3>{title}</h3><ul className="plan">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </section> : null)}
            {isCurrentApproval && (revising ? <form onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              if (await dispatch({ type: 'revise', id: run.id, version: plan.version, feedback: String(form.get('feedback')) })) {
                setHistory(undefined); setRevising(false);
              }
            }}><label>Quais ajustes você quer no plano?<textarea name="feedback" autoFocus required rows={3} maxLength={4000} disabled={busy}/></label>
              <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => setRevising(false)}>Voltar ao plano</button>
                <button className="primary" disabled={busy}>Enviar ajustes</button></div></form> :
              <div className="actions"><button className="secondary" onClick={() => setRevising(true)}>Solicitar ajustes</button>
                <button className="primary" disabled={busy} onClick={() => void dispatch({ type: 'approve', id: run.id, version: plan.version })}>Aprovar plano v{plan.version}</button></div>)}
            {run.stage === 'approved' && plan.version === currentPlan?.version && <>
              <p className="approval-note"><CheckCircle2 size={17}/> Aprovação registrada localmente para esta versão do plano.</p>
              {run.source && <button className="primary" onClick={() => setTab('Evidências')}>
                {implementation ? 'Ver implementação' : 'Iniciar implementação'}
              </button>}
            </>}
          </section> : tab === 'Atividade' ? <section className="panel"><h2>Atividade</h2>{[...run.events].reverse().map((event, index) =>
            <article className="event" key={index}><strong>{event.title}</strong><p>{event.detail}</p>
              <small>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(event.at))}</small></article>)}</section>
            : tab === 'Prompts' ? <PromptHistory key={run.id} scope={{ runId: run.id }}
              executor={run.source && (run.executor === 'Kiro' || run.executor === 'Claude Code') ? run.executor : undefined}/>
            : <ImplementationPanel key={run.id} run={run} busy={busy} checkoutRoot={state.checkoutRoot} dispatch={dispatch}/>}
        </> : <>
          <div className="heading"><div><h1>{page}</h1>{page === 'Execuções' && <p>Acompanhe os cards da aprovação até Staff.</p>}</div>
            {page === 'Execuções' && <button className="primary" onClick={() => { changeMode('azure'); setReference(''); setCreating(true); }}><Plus size={18}/> Nova execução</button>}</div>
          {page === 'Execuções' && <div className="dashboard">
            <section className="panel table"><table><thead><tr><th>Card</th><th>Executor</th><th>Etapa</th></tr></thead>
              <tbody>{state.runs.map((item) => {
                const work = item.implementations?.at(-1);
                const tone = work ? (work.status === 'completed' ? 'staff' : implementationIsActive(work.status) ? 'qa' : 'approval') : item.stage;
                return <tr key={item.id}><td><button className="card-link" onClick={() => openRun(item)}><span>#{item.card} · {item.source ? item.source.project : "Demonstração"}</span>{item.title}</button></td>
                <td>{item.executor}</td><td><span className={`status ${tone}`}>{work ? implementationLabels[work.status] : labels[item.stage]}</span></td></tr>;
              })}</tbody></table></section>
            <section className="panel queue"><h2>Caixa de entrada</h2>{renderInbox()}</section>
          </div>}
          {page === 'Caixa de entrada' && <section className="panel queue">{renderInbox()}</section>}
          {page === 'Agentes' && <div className="roles">{roles.map(({ title, detail, status, icon: Icon }) =>
            <article className="panel" key={title}><Icon size={25}/><h2>{title}</h2><p>{detail}</p><span className="status approved">{status}</span></article>)}</div>}
          {page === 'Workflows' && <section className="panel"><h2>Entrega de desenvolvimento</h2><p>Card → Plano → Código → PR → Deploy QA → Testes QA → Staff</p>
            <p>Agente: Desenvolvedor · Aprovação manual do plano</p></section>}
          {page === 'Configurações' && <section className="panel"><h2>Ambiente local</h2><p>SQLite local · Tema {state.theme === 'light' ? 'claro' : 'escuro'}</p>
            <CheckoutSettings saved={state.checkoutRoot} busy={busy} dispatch={dispatch}/>
            <h2>Integrações</h2><Connections/>
            <p>IDs sem link consultam StixFidelidade / Projetos. Para outro projeto, cole o link do card.</p></section>}
        </>}
      </main>
    </div>
  </>;
}

function App() {
  const [archive, setArchive] = useState(false);
  return archive ? <><LegacyApp/><button className="primary legacy-return" onClick={() => setArchive(false)}>Voltar à biblioteca</button></>
    : <LibraryApp openArchive={() => setArchive(true)}/>;
}

createRoot(document.getElementById('root')!).render(<App />);
