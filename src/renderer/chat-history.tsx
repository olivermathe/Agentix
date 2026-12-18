import { useCallback, useRef, useState } from 'react';
import { Check, Ellipsis, MessageSquare, X } from 'lucide-react';
import type { ChatSummary, LibraryAgent, LibraryCommand } from '../shared/library';
import { ChatActionsMenu } from './chat-actions-menu';

export function ChatHistory({ entries, agents, active, open, save }: {
  entries: ChatSummary[];
  agents: LibraryAgent[];
  active: string;
  open(entry: ChatSummary): void;
  save(command: LibraryCommand): Promise<boolean>;
}) {
  const [editing, setEditing] = useState('');
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [pendingPins, setPendingPins] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuEntry = entries.find(({ id }) => id === menu?.id);
  const agentsById = new Map(agents.map(({ id, name }) => [id, name]));
  const groups = [
    { title: 'Chats fixados', pinned: true, empty: 'Nenhum chat fixado.' },
    { title: 'Novos', pinned: false, empty: 'Nenhum chat recente.' },
  ];

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenu(undefined);
    if (restoreFocus) menuTrigger.current?.focus();
  }, []);

  function showMenu(id: string, x: number, y: number, trigger: HTMLButtonElement) {
    menuTrigger.current = trigger;
    setMenu({ id, x, y });
  }

  function editName(entry: ChatSummary) {
    if (renaming) return;
    closeMenu();
    setTitle(entry.title);
    setEditing(entry.id);
  }

  async function rename(id: string) {
    if (!title.trim() || renaming) return;
    setRenaming(true);
    try {
      if (await save({ type: 'rename-chat', id, title })) setEditing('');
    } finally { setRenaming(false); }
  }

  async function togglePin(entry: ChatSummary) {
    setPendingPins((ids) => [...ids, entry.id]);
    try {
      await save({ type: 'pin-chat', id: entry.id, pinned: !entry.pinned });
    } finally {
      setPendingPins((ids) => ids.filter((id) => id !== entry.id));
    }
  }

  return <section className="chat-history" aria-labelledby="chat-history-title">
    <h2 className="sidebar-label" id="chat-history-title">Histórico de chats</h2>
    <nav aria-label="Histórico de chats">
      {groups.map((group) => {
        const chats = entries.filter(({ pinned }) => pinned === group.pinned);
        return <div className="chat-history-group" role="group" aria-label={group.title} key={group.title}>
          <h3>{group.title}</h3>
          {chats.length === 0 && <p>{group.empty}</p>}
          {chats.map((entry) => editing === entry.id ? (
            <form className="chat-rename" key={entry.id} onSubmit={(event) => { event.preventDefault(); void rename(entry.id); }}>
              <input aria-label="Nome do chat" autoFocus value={title} maxLength={100} disabled={renaming}
                onFocus={(event) => event.target.select()} onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') setEditing(''); }}/>
              <button type="submit" aria-label="Salvar nome" title="Salvar nome" disabled={!title.trim() || renaming}><Check size={15}/></button>
              <button type="button" aria-label="Cancelar edição" title="Cancelar edição" disabled={renaming}
                onClick={() => setEditing('')}><X size={15}/></button>
            </form>
          ) : (
            <div className="chat-history-row" key={entry.id}
              onContextMenu={(event) => {
                event.preventDefault();
                const trigger = event.currentTarget.querySelector<HTMLButtonElement>('.chat-history-more');
                if (trigger) showMenu(entry.id, event.clientX, event.clientY, trigger);
              }}>
              <button className="chat-history-link" aria-current={active === entry.id ? 'page' : undefined} title={entry.title}
                onClick={(event) => { if (event.detail < 2) open(entry); }}
                onKeyDown={(event) => {
                  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const anchor = event.currentTarget.getBoundingClientRect();
                    showMenu(entry.id, anchor.left + 8, anchor.bottom, event.currentTarget);
                  }
                }}>
                <MessageSquare size={16}/>
                <span><strong onDoubleClick={() => editName(entry)}>{entry.title}</strong>
                  <small>{agentsById.get(entry.agentId) ?? 'Agente excluído'}</small></span>
              </button>
              <button type="button" className="chat-history-more" aria-label={'Mais ações para ' + entry.title}
                title="Mais ações" aria-haspopup="menu" aria-expanded={menu?.id === entry.id}
                onClick={(event) => {
                  const anchor = event.currentTarget.getBoundingClientRect();
                  showMenu(entry.id, anchor.right, anchor.bottom, event.currentTarget);
                }}><Ellipsis size={16}/></button>
            </div>
          ))}
        </div>;
      })}
    </nav>
    {menu && menuEntry && <ChatActionsMenu x={menu.x} y={menu.y} pinned={menuEntry.pinned} close={closeMenu}
      rename={() => editName(menuEntry)} togglePin={() => {
        closeMenu(true);
        if (!pendingPins.includes(menuEntry.id)) void togglePin(menuEntry);
      }}/>}
  </section>;
}
