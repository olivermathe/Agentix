import { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';

const labels = {
  mcp: { title: 'MCPs do agente', singular: 'MCP', empty: 'Conecte um servidor no catálogo de ferramentas para vinculá-lo.' },
  agent: { title: 'Agentes vinculados', singular: 'agente', empty: 'Crie outro agente na biblioteca para vinculá-lo.' },
  skill: { title: 'Skills vinculadas', singular: 'skill', empty: 'Crie uma skill na biblioteca para vinculá-la.' },
  tool: { title: 'Ferramentas HTTP vinculadas', singular: 'ferramenta', empty: 'Cadastre uma ferramenta HTTP no catálogo para vinculá-la.' },
};

export function AgentAccess({ items, selected, onChange, kind = 'mcp' }: {
  items: { id: string; name: string }[];
  kind?: keyof typeof labels;
  selected: string[];
  onChange(ids: string[]): void;
}) {
  const listId = useId();
  const { title, singular, empty } = labels[kind];
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const term = normalize(query.trim());
  const linked = items.filter(({ id }) => selected.includes(id));
  const matches = items.filter((connection) => !selected.includes(connection.id) &&
    normalize(connection.name).includes(term));
  const expanded = open && matches.length > 0;
  const active = expanded ? matches[activeIndex] : undefined;

  function add(id: string) {
    onChange([...selected, id]);
    setQuery('');
    setOpen(false);
    setActiveIndex(-1);
  }

  return <section className="editor-section agent-access">
    <h2>{title}</h2>
    <div className="agent-mcp-search">
      <label>{'Adicionar ' + singular}
        <input type="text" role="combobox" value={query} placeholder={'Buscar por nome'}
          aria-expanded={expanded} aria-controls={expanded ? listId : undefined} aria-autocomplete="list" autoComplete="off"
          aria-activedescendant={active ? listId + '-' + active.id : undefined}
          onFocus={() => setOpen(true)}
          onBlur={() => { setOpen(false); setActiveIndex(-1); }}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(-1); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              setActiveIndex(-1);
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              if (!matches.length) return;
              event.preventDefault();
              setOpen(true);
              const step = event.key === 'ArrowDown' ? 1 : -1;
              const next = activeIndex < 0 || !open ? (step > 0 ? 0 : matches.length - 1) :
                (activeIndex + step + matches.length) % matches.length;
              setActiveIndex(next);
              document.getElementById(listId + '-' + matches[next].id)?.scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter' && expanded) {
              event.preventDefault();
              add((active ?? matches[0]).id);
            }
          }}/>
      </label>
      {expanded && <ul id={listId} role="listbox" aria-label={'Opções de ' + singular}>
        {matches.map(({ id, name }, index) => <li key={id} id={listId + '-' + id} role="option"
          aria-selected={index === activeIndex} onMouseDown={(event) => event.preventDefault()} onClick={() => add(id)}>{name}</li>)}
      </ul>}
      {open && query.trim() && !matches.length && <p role="status">{'Nenhum resultado com esse nome.'}</p>}
    </div>
    {items.length === 0 && <p>{empty}</p>}
    {linked.length > 0 && <ul className="agent-mcp-links" aria-label={title}>
      {linked.map(({ id, name }) => <li className="editor-item" key={id}>
        <span>{name}</span>
        <button type="button" className="secondary" aria-label={'Remover ' + name}
          onClick={() => onChange(selected.filter((item) => item !== id))}><Trash2 size={15}/> Remover</button>
      </li>)}
    </ul>}
  </section>;
}
