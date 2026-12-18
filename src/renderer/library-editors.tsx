import { useState } from 'react';
import type { McpConnection, Tool } from '../shared/tools';
import { Plus, Trash2 } from 'lucide-react';
import { executors, type Executor } from '../shared/contracts';
import type { LibraryAgent, LibraryCommand, LibrarySkill } from '../shared/library';
import { AgentAccess } from './agent-access';

export function AgentEditor({ initial, connections, agents, skills, tools, save, close, remove }: {
  initial: LibraryAgent; connections: McpConnection[]; agents: LibraryAgent[]; skills: LibrarySkill[]; tools: Tool[];
  save(command: LibraryCommand): Promise<boolean>; close(): void; remove?: () => void;
}) {
  const [agent, setAgent] = useState(initial);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const questionLimit = agent.suggestions.length >= 8;
  function amend(fields: Partial<LibraryAgent>) { setAgent((current) => ({ ...current, ...fields })); }

  function addQuestion() {
    const text = question.trim();
    if (!text || questionLimit) return;
    amend({ suggestions: [...agent.suggestions, text] });
    setQuestion('');
  }

  return <div className="agent-editor agent-builder">
    <form id="agent-settings-form" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      try {
        if (await save({ type: 'save-agent', agent })) close();
      } finally { setBusy(false); }
    }}>
      <div className="library-heading"><h1>{remove ? 'Editar agente' : 'Novo agente'}</h1>
        <div className="actions">
          <button type="button" className="secondary" onClick={close} disabled={busy}>Cancelar</button>
          <button className="primary" disabled={busy}>Salvar agente</button>
        </div>
      </div>
      <div className="editor-fields"><label>Nome<input value={agent.name} onChange={(event) => amend({ name: event.target.value })} maxLength={100} required autoFocus/></label>
        <label>Executor padrão<select value={agent.executor} onChange={(event) => amend({ executor: event.target.value as Executor })}>{executors.map((item) => <option key={item}>{item}</option>)}</select></label></div>
      <label>Descrição<textarea value={agent.description} onChange={(event) => amend({ description: event.target.value })}
        maxLength={1000} rows={4} placeholder="Para que este agente serve?"/></label>
      <label>Prompt inicial<textarea value={agent.prompt} onChange={(event) => amend({ prompt: event.target.value })} rows={6}
        maxLength={20000} required placeholder="Defina o papel, as instruções e o formato de resposta."/></label>
    </form>
    <AgentAccess items={connections} selected={agent.mcpIds ?? []} onChange={(mcpIds) => amend({ mcpIds })}/>
    <AgentAccess kind="skill" items={skills} selected={agent.skillIds} onChange={(skillIds) => amend({ skillIds })}/>
    <AgentAccess kind="tool" items={tools.filter(item => item.kind !== 'mcp')} selected={agent.toolIds ?? []}
      onChange={(toolIds) => amend({ toolIds })}/>
    <AgentAccess kind="agent" items={agents.filter(item => item.id !== agent.id)} selected={agent.agentIds ?? []}
      onChange={(agentIds) => amend({ agentIds })}/>
    <section className="editor-section agent-faq" aria-labelledby="agent-faq-heading">
      <h2 id="agent-faq-heading">Perguntas frequentes</h2>
      <form className="agent-question-entry" onSubmit={(event) => { event.preventDefault(); addQuestion(); }}>
        <label>Nova pergunta<textarea rows={2} value={question} maxLength={500} disabled={questionLimit}
          placeholder="Ex. Quais PRs estão vinculados a este card?" onChange={(event) => setQuestion(event.target.value)}/></label>
        <button className="secondary" disabled={!question.trim() || questionLimit}><Plus size={16}/> Adicionar</button>
      </form>
      {questionLimit && <p>Limite de oito perguntas atingido.</p>}
      {agent.suggestions.length > 0 && <ul className="agent-faq-list" aria-label="Perguntas adicionadas">
        {agent.suggestions.map((item, index) => <li key={index} className="editor-item">
          <span>{item}</span>
          <button type="button" className="secondary" aria-label={'Excluir pergunta: ' + item}
            onClick={() => amend({ suggestions: agent.suggestions.filter((_, position) => position !== index) })}>
            <Trash2 size={15}/> Excluir
          </button>
        </li>)}
      </ul>}
    </section>
    <div className="editor-actions">
      {remove && <button type="button" className="secondary danger-text" disabled={busy} onClick={remove}>Excluir agente</button>}
      <div className="actions"><button form="agent-settings-form" className="primary" disabled={busy}>Salvar agente</button></div>
    </div>
  </div>;
}

export function SkillEditor({ initial, save, close, remove }: {
  initial: LibrarySkill; save(command: LibraryCommand): Promise<boolean>; close(): void; remove?: () => void;
}) {
  const [skill, setSkill] = useState(initial);
  const [busy, setBusy] = useState(false);
  function amend(fields: Partial<LibrarySkill>) { setSkill((current) => ({ ...current, ...fields })); }
  return <form className="agent-editor" onSubmit={async (event) => {
    event.preventDefault();
    setBusy(true);
    try { if (await save({ type: 'save-skill', skill })) close(); } finally { setBusy(false); }
  }}>
    <div className="library-heading"><h1>{initial.name ? 'Editar skill' : 'Nova skill'}</h1></div>
    <div className="editor-fields"><label>Nome<input value={skill.name} onChange={(event) => amend({ name: event.target.value })} required maxLength={100} autoFocus/></label>
      <label>Comando após a barra<input value={skill.slug} onChange={(event) => amend({ slug: event.target.value.toLowerCase() })} required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} placeholder="revisar-texto"/></label></div>
    <label>Descrição<input value={skill.description} onChange={(event) => amend({ description: event.target.value })} maxLength={180}/></label>
    <label>Instruções<textarea value={skill.prompt} rows={9} onChange={(event) => amend({ prompt: event.target.value })} maxLength={20000} required/></label>
    <div className="editor-actions">{remove && <button type="button" className="secondary danger-text" disabled={busy} onClick={remove}>Excluir skill</button>}
      <div className="actions"><button type="button" className="secondary" onClick={close}>Cancelar</button><button className="primary" disabled={busy}>Salvar skill</button></div>
    </div>
  </form>;
}
