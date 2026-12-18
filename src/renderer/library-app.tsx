import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, BookOpen, Bot, ChevronRight, Clock3, Command, Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings2, Square, Sun, Trash2, Wrench, Plug } from 'lucide-react';
import { executors, type Executor } from '../shared/contracts';
import type { ChatMessageRole, ChatSummary, LibraryAgent, LibraryApi, LibraryChat, LibraryCommand, LibraryData, LibrarySkill, WorkspaceAction } from '../shared/library';
import { ChatAttachments } from './chat-attachments';
import { ExecutorPermissions } from './executor-permissions';
import { ChatWorkspaceControls, WorkspaceChanges } from './chat-workspace-controls';
import { ChatHistory } from './chat-history';
import { AgentEditor, SkillEditor } from './library-editors';
import { Connections } from './connections';
import { AnswerMarkdown } from './answer-markdown';
import { ToolEditor } from './tool-editor';
import type { McpConnection, Tool } from '../shared/tools';
import { McpEditor } from './mcp-editor';
import { McpDirectory, type McpPreset } from './mcp-directory';
import encaixe from '../../assets/agentix.png';
import './library.css';

declare global { interface Window { agentixLibrary: LibraryApi } }

type Page = 'agents' | 'skills' | 'tools' | 'connections';
type McpEdit = { mode: 'manual'; local?: boolean } | { mode: 'preset'; preset: McpPreset } | { mode: 'saved'; connection: McpConnection };
const sections = [
  { id: 'agents', label: 'Agentes', icon: Bot },
  { id: 'skills', label: 'Skills', icon: Command },
  { id: 'tools', label: 'Ferramentas', icon: Wrench },
  { id: 'connections', label: 'Conexões', icon: Settings2 },
] as const;
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Não foi possível concluir a operação.';

const tokenNumber = new Intl.NumberFormat('pt-BR');

interface PendingReply { question: string; executor: Executor; activity: string[]; running: boolean }

function ChatActivity({ entries, running = false }: { entries: string[]; running?: boolean }) {
  if (!entries.length) return null;
  return <details className="chat-activity" open={running}>
    <summary><span role={running ? 'status' : undefined}>{running ? entries.at(-1) : 'Atividade da execução'}</span></summary>
    <ol>{entries.slice(0, running ? -1 : undefined).map((label, index) => <li key={index}>{label}</li>)}</ol>
  </details>;
}

function Chat({ agent, skills, thread, pending: attempt, executor, onSelectExecutor, onSend, configureWorkspace, configureNativeTools, configureDebugMode, removeMessage, back, edit }: {
  agent: LibraryAgent; skills: LibrarySkill[]; thread: LibraryChat; pending?: PendingReply; executor: Executor;
  onSelectExecutor(executor: Executor): void; onSend(question: string, executor: Executor): Promise<void>;
  configureNativeTools(executor: Executor, allowed: boolean): Promise<void>;
  configureDebugMode(enabled: boolean): Promise<void>;
  removeMessage(turnId: string, role: ChatMessageRole): Promise<void>;
  configureWorkspace(action: WorkspaceAction): Promise<void>;
  back(): void; edit(): void;
}) {
  const { turns } = thread;
  const pending = attempt?.running ? attempt : undefined;
  const subtitle = thread.title || agent.description;
  const [text, setText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const slash = /^\/([a-z0-9-]*)$/i.exec(text.trim());
  const matches = slash ? skills.filter((item) => item.slug.startsWith(slash[1].toLowerCase())) : [];
  const attached = skills.filter(({ id }) => agent.skillIds.includes(id));

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [turns.length, attempt]);
  function fill(value: string) { setText(value); input.current?.focus(); }
  async function send() {
    const question = text.trim();
    if (!question || pending || deleting) return;
    setError('');
    setText('');
    try { await onSend(question, executor); }
    catch (problem) { setText(question); setError(errorText(problem)); }
  }

  async function deleteMessage(turnId: string, role: ChatMessageRole) {
    if (pending || deleting) return;
    const target = role === 'user' ? 'esta mensagem' : 'esta resposta e seus anexos';
    if (!window.confirm(`Excluir ${target} do chat?`)) return;
    setDeleting(true);
    setError('');
    try { await removeMessage(turnId, role); }
    catch (problem) { setError(errorText(problem)); }
    finally { setDeleting(false); }
  }

  function deleteButton(id: string, role: ChatMessageRole) {
    const label = role === 'user' ? 'Excluir mensagem' : 'Excluir resposta';
    return <button type="button" className="chat-delete" aria-label={label} title={label} disabled={!!pending || deleting}
      onClick={() => void deleteMessage(id, role)}><Trash2 size={15}/></button>;
  }

  return <section className="library-chat">
    <header className="chat-header">
      <button className="chat-back" onClick={back} disabled={!!pending} aria-label="Agentes" title="Voltar para agentes"><ArrowLeft size={18}/></button>
      <div className="chat-name"><h1>{agent.name}</h1><p title={subtitle}>{subtitle}</p></div>
      <div className="chat-header-actions">
        <ChatWorkspaceControls workspace={thread.workspace} disabled={!!pending} configure={configureWorkspace}/>
        <label className="chat-executor"><span className="visually-hidden">Modelo</span>
          <select value={executor} disabled={!!pending} onChange={(event) => onSelectExecutor(event.target.value as Executor)}>
            {executors.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <ExecutorPermissions executor={executor} permissions={thread.nativeTools} debugMode={thread.debugMode} disabled={!!pending}
          configure={configureNativeTools} configureDebug={configureDebugMode} openDebugLogs={() => window.agentixLibrary.openDebugLogs(thread.id)}/>
        <button className="secondary" onClick={edit} disabled={!!pending}>Editar agente</button>
      </div>
    </header>
    <div className="chat-content">
      {!turns.length && !attempt && <div className="chat-welcome">
        <span className="library-symbol"><Bot size={26}/></span>
        <h2>Como posso ajudar?</h2>
        {agent.suggestions.length > 0 && <div className="chat-suggestions">{agent.suggestions.map((suggestion, index) =>
          <button className="secondary" key={index} onClick={() => fill(suggestion)}>{suggestion}<ChevronRight size={16}/></button>)}</div>}
      </div>}
      {turns.map((turn) => <article className="chat-turn" key={turn.id}>
        {turn.question && <div className="chat-question-row">
          {deleteButton(turn.id, 'user')}
          <div className="chat-question">{turn.question}</div>
        </div>}
        {!turn.replyDeleted && <div className="chat-answer">
          <div className="chat-answer-header">
            <small><span className="chat-agent-mark"><Bot size={14}/></span>{agent.name} · {turn.executor}</small>
            {deleteButton(turn.id, 'assistant')}
          </div>
          <ChatActivity entries={turn.activity ?? []}/>
          {turn.answer && <AnswerMarkdown text={turn.answer}/>}
          {!!turn.artifacts?.length && <ChatAttachments chatId={thread.id} turnId={turn.id} artifacts={turn.artifacts}/>}
          {!!turn.changes?.length && <WorkspaceChanges changes={turn.changes}/>}
          {turn.usage && <footer className="chat-token-usage">
            <strong>{tokenNumber.format(turn.usage.input + turn.usage.output)} tokens{turn.usage.partial ? ' (parcial)' : ''}</strong>
            {' · '}{tokenNumber.format(turn.usage.input)} de entrada · {tokenNumber.format(turn.usage.output)} de saída
            {!!turn.usage.cachedInput && <> · {tokenNumber.format(turn.usage.cachedInput)} da entrada lidos do cache</>}
          </footer>}
          {turn.usage === null && <footer className="chat-token-usage">Contagem de tokens indisponível</footer>}
          {turn.sources.length > 0 && <footer>Fontes consultadas · {turn.sources.join(' · ')}</footer>}</div>}
      </article>)}
      {attempt && <article className="chat-turn">
        <div className="chat-question">{attempt.question}</div>
        <ChatActivity entries={attempt.activity} running={attempt.running}/>
      </article>}
      <div ref={bottom}/>
    </div>
    <div className="chat-controls">
      {attached.length > 0 && <div className="library-tags" aria-label="Skills vinculadas">
        {attached.map((skill) => <span key={skill.id}>/{skill.slug}</span>)}
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {slash && <div className="slash-menu" aria-label="Skills disponíveis">
        {matches.length ? matches.map((skill) => <button key={skill.id} onClick={() => fill('/' + skill.slug + ' ')}>
          <code>/{skill.slug}</code><span>{skill.description || skill.name}</span>
        </button>) : <p>Nenhuma skill encontrada.</p>}
      </div>}
      <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea aria-label="Mensagem" ref={input} value={text} rows={2} maxLength={12000} disabled={!!pending}
          placeholder="Escreva uma mensagem ou digite / para usar uma skill" onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.form?.requestSubmit();
          }}/>
        <div className="composer-bar">
          <button type="button" className="secondary" disabled={!!pending} onClick={() => fill('/')}><Command size={15}/> Skills</button>
          {pending ? <button type="button" className="primary chat-send" aria-label="Cancelar" title="Cancelar"
            onClick={() => void window.agentixLibrary.cancel(thread.id)}><Square size={15}/></button>
            : <button className="primary chat-send" aria-label="Enviar" title="Enviar" disabled={!text.trim() || deleting}><ArrowUp size={19}/></button>}
        </div>
      </form>
    </div>
  </section>;
}

export function LibraryApp({ openArchive }: { openArchive(): void }) {
  const [data, setData] = useState<LibraryData>();
  const [page, setPage] = useState<Page>('agents');
  const [chat, setChat] = useState('');
  const [threads, setThreads] = useState<Record<string, LibraryChat>>({});
  const [pendingReplies, setPendingReplies] = useState<Record<string, PendingReply>>({});
  const opening = useRef('');
  const [agentDraft, setAgentDraft] = useState<LibraryAgent>();
  const [skillDraft, setSkillDraft] = useState<LibrarySkill>();
  const [toolDraft, setToolDraft] = useState<Tool>();
  const [mcpDraft, setMcpDraft] = useState<McpEdit>();
  const [mcpBrowse, setMcpBrowse] = useState(false);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [agentPicker, setAgentPicker] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!agentPicker) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setAgentPicker(false);
    }
    window.addEventListener('pointerdown', dismiss);
    return () => window.removeEventListener('pointerdown', dismiss);
  }, [agentPicker]);
  useEffect(() => window.agentixLibrary.subscribeActivity(({ chatId, label }) => {
    setPendingReplies(current => {
      const reply = current[chatId];
      if (!reply?.running) return current;
      return { ...current, [chatId]: { ...reply, activity: [...reply.activity, label] } };
    });
  }), []);
  useEffect(() => { window.agentixLibrary.read().then(setData).catch((error) => setError(errorText(error))); }, []);
  useEffect(() => { if (data) document.documentElement.dataset.theme = data.theme; }, [data?.theme]);

  async function save(command: LibraryCommand): Promise<boolean> {
    setError('');
    try { setData(await window.agentixLibrary.update(command)); return true; }
    catch (problem) { setError(errorText(problem)); return false; }
  }
  function navigate(next: Page) { setAgentPicker(false); opening.current = ''; setPage(next); setChat(''); setAgentDraft(undefined); setSkillDraft(undefined); setToolDraft(undefined); setMcpDraft(undefined); setMcpBrowse(false); setError(''); }

  async function removeAgent(agentId: string) {
    if (!window.confirm('Excluir este agente e todas as suas conversas?')) return;
    if (!await save({ type: 'remove-agent', id: agentId })) return;
    navigate('agents');
    const removedChats = new Set(Object.values(threads).filter(item => item.agentId === agentId).map(item => item.id));
    setThreads((current) => Object.fromEntries(Object.entries(current).filter(([, item]) => item.agentId !== agentId)));
    setPendingReplies((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !removedChats.has(id))));
  }

  function startChat(agent: LibraryAgent) {
    const id = crypto.randomUUID();
    navigate('agents');
    setThreads((current) => ({ ...current, [id]: { id, agentId: agent.id, title: '', executor: agent.executor, updatedAt: '', pinned: false, turns: [] } }));
    setChat(id);
  }

  async function openChat(summary: ChatSummary) {
    navigate('agents');
    setChat(summary.id);
    if (threads[summary.id]) return;
    opening.current = summary.id;
    try {
      const thread = await window.agentixLibrary.readChat(summary.id);
      setThreads((current) => current[summary.id] ? current : { ...current, [summary.id]: thread });
    } catch (problem) {
      if (opening.current === summary.id) {
        setChat('');
        setError(errorText(problem));
      }
    }
  }

  async function sendToChat(thread: LibraryChat, question: string, executor: Executor) {
    const { id, agentId } = thread;
    setPendingReplies((current) => ({ ...current, [id]: { question, executor, running: true, activity: ['Iniciando a execução'] } }));
    try {
      const { chat, turn } = await window.agentixLibrary.send(id, agentId, question, executor);
      setThreads((current) => ({ ...current, [id]: { ...chat, workspace: current[id]?.workspace, nativeTools: current[id]?.nativeTools, debugMode: current[id]?.debugMode, turns: [...(current[id]?.turns ?? thread.turns), turn] } }));
      setData((current) => current && ({
        ...current,
        chats: [chat, ...current.chats.filter((item) => item.id !== id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      }));
      setPendingReplies((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    } catch (problem) {
      setPendingReplies((current) => ({ ...current, [id]: { ...current[id], running: false } }));
      throw problem;
    }
  }

  if (!data) return <main className="loading" role="status">{error || 'Abrindo Agentix…'}</main>;
  const loaded = threads[chat];
  const summary = data.chats.find(({ id }) => id === chat);
  const thread = loaded && summary ? { ...loaded, title: summary.title } : loaded;
  const agent = data.agents.find(({ id }) => id === thread?.agentId);
  const savedAgent = agentDraft && data.agents.some(({ id }) => id === agentDraft.id);
  const savedConnection = mcpDraft?.mode === 'saved' ? mcpDraft.connection : undefined;
  const presetConnection = mcpDraft?.mode === 'preset' ? mcpDraft.preset : undefined;
  const savedTool = toolDraft && data.tools.some(({ id }) => id === toolDraft.id);
  const savedSkill = skillDraft && data.skills.some(({ id }) => id === skillDraft.id);

  return <>
    <header className={'titlebar library-titlebar' + (sidebarOpen ? '' : ' sidebar-collapsed')}>
      <div className="library-brand">
        <span className="brand"><img src={encaixe} alt="" width="26" height="26"/>Agentix</span>
        <button className="sidebar-toggle" type="button" aria-controls="library-sidebar" aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? 'Recolher menu lateral' : 'Abrir menu lateral'} onClick={() => { setAgentPicker(false); setSidebarOpen(!sidebarOpen); }}
          title={sidebarOpen ? 'Recolher menu lateral' : 'Abrir menu lateral'}>
          {sidebarOpen ? <PanelLeftClose size={18}/> : <PanelLeftOpen size={18}/>}
        </button>
      </div>
    </header>
    <div className={'shell library-shell' + (sidebarOpen ? '' : ' sidebar-collapsed')}>
      <aside className="sidebar library-sidebar" id="library-sidebar" hidden={!sidebarOpen}>
        <div className="quick-chat" ref={picker} onKeyDown={(event) => {
          if (event.key === 'Escape' && agentPicker) { setAgentPicker(false); pickerButton.current?.focus(); }
        }}>
          <button type="button" className="quick-chat-trigger" ref={pickerButton} aria-expanded={agentPicker}
            onClick={() => setAgentPicker(!agentPicker)}><Plus size={17}/> Novo chat</button>
          {agentPicker && <div className="quick-chat-picker" aria-label="Escolher agente">
            {data.agents.length ? data.agents.map((item, index) =>
              <button type="button" key={item.id} autoFocus={index === 0} onClick={() => startChat(item)}>
                <Bot size={16}/><span>{item.name}<small>{item.executor}</small></span>
              </button>) : <p>Crie um agente para começar.</p>}
          </div>}
        </div>
        <div className="library-side-nav"><span className="sidebar-label">Biblioteca</span>
          <nav aria-label="Biblioteca">{sections.map(({ id, label, icon: Icon }) => <button key={id} aria-current={!chat && page === id ? 'page' : undefined}
            onClick={() => navigate(id)}><Icon size={18}/>{label}</button>)}</nav>
        </div>
        <ChatHistory entries={data.chats} agents={data.agents} active={chat} open={(entry) => void openChat(entry)} save={save}/>
        <div className="library-sidebar-footer">
          <button className="archive-link" onClick={openArchive}><Clock3 size={17}/> Fluxo anterior</button>
          <div className="theme" role="group" aria-label="Tema">
            <button aria-pressed={data.theme === 'light'} onClick={() => void save({ type: 'theme', theme: 'light' })}><Sun size={14}/> Claro</button>
            <button aria-pressed={data.theme === 'dark'} onClick={() => void save({ type: 'theme', theme: 'dark' })}><Moon size={14}/> Escuro</button>
          </div>
        </div>
      </aside>
      <main className={'main library-main' + (thread && agent && !agentDraft ? ' library-main-chat' : '')}>
        {error && <div className="error" role="alert">{error}</div>}
        {agentDraft ? <AgentEditor key={agentDraft.id} initial={agentDraft} connections={data.mcpConnections} agents={data.agents}
          skills={data.skills} tools={data.tools} save={save} close={() => setAgentDraft(undefined)}
          remove={savedAgent ? () => void removeAgent(agentDraft.id) : undefined}/>
          : mcpDraft ? <McpEditor key={savedConnection?.id ?? presetConnection?.id ?? 'manual'}
            initial={savedConnection} preset={presetConnection} manualLocal={mcpDraft.mode === 'manual' && mcpDraft.local} save={save} close={() => setMcpDraft(undefined)}
            remove={savedConnection ? () => {
              if (window.confirm('Desconectar este MCP dos agentes?')) void save({ type: 'remove-mcp', id: savedConnection.id }).then((ok) => {
                if (ok) setMcpDraft(undefined);
              });
            } : undefined}/>
          : mcpBrowse ? <McpDirectory connections={data.mcpConnections} save={save} back={() => { setMcpBrowse(false); setError(''); }}
            manual={(local) => { setError(''); setMcpDraft({ mode: 'manual', local }); }}
            configure={(connection) => { setError(''); setMcpDraft({ mode: 'saved', connection }); }}
            configurePreset={(preset) => { setError(''); setMcpDraft({ mode: 'preset', preset }); }}/>
          : toolDraft ? <ToolEditor key={toolDraft.id} initial={toolDraft} save={save} close={() => setToolDraft(undefined)}
            remove={savedTool && toolDraft.kind === 'http' ? () => {
              if (window.confirm('Excluir esta ferramenta?')) void save({ type: 'remove-tool', id: toolDraft.id }).then((ok) => {
                if (ok) setToolDraft(undefined);
              });
            } : undefined}/>
          : skillDraft ? <SkillEditor key={skillDraft.id} initial={skillDraft} save={save} close={() => setSkillDraft(undefined)}
            remove={savedSkill ? () => {
              if (window.confirm('Excluir esta skill da biblioteca e dos agentes vinculados?')) void save({ type: 'remove-skill', id: skillDraft.id }).then((ok) => {
                if (ok) setSkillDraft(undefined);
              });
            } : undefined}/>
            : thread && agent ? <Chat key={thread.id} agent={agent} skills={data.skills} thread={thread}
              pending={pendingReplies[thread.id]} executor={thread.executor}
              onSelectExecutor={(executor) => setThreads((current) => ({ ...current, [thread.id]: { ...current[thread.id], executor } }))}
              configureNativeTools={async (executor, allowed) => {
                const nativeTools = await window.agentixLibrary.configureNativeTools(thread.id, agent.id, executor, allowed);
                setThreads((current) => ({ ...current, [thread.id]: { ...current[thread.id], nativeTools } }));
              }}
              configureDebugMode={async (enabled) => {
                const debugMode = await window.agentixLibrary.configureDebugMode(thread.id, agent.id, enabled);
                setThreads((current) => ({ ...current, [thread.id]: { ...current[thread.id], debugMode } }));
              }}
              configureWorkspace={async (action) => {
                const workspace = await window.agentixLibrary.configureWorkspace(thread.id, agent.id, action);
                setThreads((current) => ({ ...current, [thread.id]: { ...current[thread.id], workspace } }));
              }}
              removeMessage={async (turnId, role) => {
                const updated = await window.agentixLibrary.removeMessage(thread.id, turnId, role);
                setThreads((current) => ({ ...current, [thread.id]: { ...updated, executor: current[thread.id]?.executor ?? updated.executor } }));
                setData((current) => current && ({ ...current, chats: current.chats.map(item =>
                  item.id === thread.id ? { ...item, title: updated.title } : item) }));
              }}
              onSend={(question, executor) => sendToChat(thread, question, executor)}
              back={() => navigate('agents')} edit={() => setAgentDraft(agent)}/>
            : chat ? <p role="status">{thread ? 'O agente desta conversa está indisponível.' : 'Carregando conversa…'}</p>
            : page === 'agents' ? <>
              <div className="library-heading"><div><h1>Agentes</h1><p>Configure instruções e converse com o executor da sua escolha.</p></div>
                <button className="primary" onClick={() => setAgentDraft({ id: crypto.randomUUID(), name: '', description: '', prompt: '', suggestions: [], executor: 'Kiro', skillIds: [], mcpIds: [] })}>
                  <Plus size={17}/> Novo agente
                </button></div>
              <div className="library-list">{data.agents.map((item) => <article className="library-row" key={item.id}>
                <span className="library-symbol"><Bot size={21}/></span>
                <div className="library-row-content"><h2>{item.name}</h2>{item.description && <p>{item.description}</p>}
                  <div className="library-tags"><span>{item.executor}</span>{!!item.mcpIds?.length && <span>{item.mcpIds.length} {item.mcpIds.length === 1 ? 'MCP' : 'MCPs'}</span>}</div>
                </div>
                <div className="row-actions">
                  <button className="secondary chat-delete" onClick={() => void removeAgent(item.id)}
                    aria-label={`Excluir agente ${item.name}`} title="Excluir agente"><Trash2 size={15}/></button>
                  <button className="secondary" onClick={() => setAgentDraft(item)}>Editar</button>
                  <button className="primary" onClick={() => startChat(item)}>Conversar <ChevronRight size={15}/></button></div>
              </article>)}</div>
              {!data.agents.length && <p>Crie seu primeiro agente para começar uma conversa.</p>}
            </> : page === 'skills' ? <>
              <div className="library-heading"><div><h1>Skills</h1><p>Reutilize instruções nos agentes ou chame uma skill com / na conversa.</p></div>
                <button className="primary" onClick={() => setSkillDraft({ id: crypto.randomUUID(), name: '', slug: '', description: '', prompt: '' })}><Plus size={17}/> Nova skill</button></div>
              <div className="library-list">{data.skills.map((item) => <article className="library-row" key={item.id}>
                <span className="library-symbol"><BookOpen size={21}/></span>
                <div className="library-row-content"><h2>{item.name}</h2>{item.description && <p>{item.description}</p>}
                  <div className="library-tags"><span>/{item.slug}</span></div>
                </div>
                <div className="row-actions"><button className="secondary" onClick={() => setSkillDraft(item)}>Editar skill</button></div>
              </article>)}</div>
            </> : page === 'tools' ? <>
              <div className="library-heading"><div><h1>Ferramentas</h1><p>Gerencie consultas HTTP e servidores MCP.</p></div>
                <div className="actions"><button className="secondary" onClick={() => { setMcpBrowse(true); setError(''); }}><Plug size={16}/> Conectar MCP</button>
                <button className="primary" onClick={() => setToolDraft({ id: crypto.randomUUID(), kind: 'http', name: '', description: '', url: '', auth: { kind: 'none' } })}>
                  <Plus size={17}/> Nova ferramenta
                </button></div></div>
              <div className="library-list">{data.tools.filter((item) => item.kind !== 'mcp').map((item) => <article className="library-row" key={item.id}>
                <span className="library-symbol"><Wrench size={21}/></span>
                <div className="library-row-content"><h2>{item.name}</h2>{item.description && <p>{item.description}</p>}
                  <div className="library-tags"><span>{item.kind === 'http' ? 'HTTP GET' : 'Azure DevOps'}</span>
                    {item.kind === 'http' && item.auth.kind !== 'none' && <span>Autenticada</span>}</div>
                </div>
                <div className="row-actions"><button className="secondary" onClick={() => setToolDraft(item)}>
                  {item.kind === 'http' ? 'Editar e testar' : 'Testar'}
                </button></div>
              </article>)}</div>
              {data.mcpConnections.length > 0 && <section className="mcp-connections">
                <h2>Servidores MCP</h2>
                {data.mcpConnections.map((connection) => {
                  const serverTools = data.tools.filter((item) => item.kind === 'mcp' && item.serverId === connection.id);
                  return <details className="panel mcp-server" key={connection.id}>
                    <summary><strong>{connection.name}</strong><span>{serverTools.length} ferramentas</span></summary>
                    <div className="mcp-server-actions"><code>{connection.local?.kind === 'azure-devops' ? 'Local (stdio) · ' + connection.local.organization :
                      connection.local?.kind === 'command' ? 'Local (stdio) · ' + connection.local.command : connection.url}</code>
                      <button className="secondary" onClick={() => setMcpDraft({ mode: 'saved', connection })}>Configurar MCP</button></div>
                    {serverTools.map((item) => <div className="editor-item" key={item.id}>
                      <div><strong>{item.name}</strong><p>{item.description}</p></div>
                      <button className="secondary" onClick={() => setToolDraft(item)}>Testar</button>
                    </div>)}
                  </details>;
                })}
              </section>}
            </> : <>
              <div className="library-heading"><div><h1>Conexões</h1><p>O Agentix usa as sessões dos CLIs instalados e a conta do Azure CLI.</p></div></div>
              <Connections providers={['azure', 'kiro', 'codex', 'copilot', 'claude']}/>
            </>}
      </main>
    </div>
  </>;
}
