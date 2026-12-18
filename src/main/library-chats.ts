import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Executor } from '../shared/contracts';
import type { ChatMessageRole, ChatSettings, ChatSummary, ChatWorkspace, NativeToolPermissions, Turn } from '../shared/library';

export interface ChatContext {
  name: string;
  content: string;
}

interface StoredTurn extends Turn {
  context?: ChatContext[];
}

function titleFrom(question: string) {
  const text = question.trim().replace(/\s+/g, ' ');
  const characters = Array.from(text);
  return characters.length > 72 ? characters.slice(0, 71).join('') + '…' : text || 'Conversa';
}

export function openLibraryChats(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_chat (
      id TEXT PRIMARY KEY,
      agentId TEXT NOT NULL,
      title TEXT NOT NULL,
      executor TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      turns TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      workspace TEXT NOT NULL DEFAULT '',
      nativeTools TEXT NOT NULL DEFAULT '{}',
      debugMode INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS library_chat_agent ON library_chat (agentId);
    CREATE INDEX IF NOT EXISTS library_chat_activity ON library_chat (updatedAt DESC);
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(library_chat)').all().map(({ name }) => name));
  if (!columns.has('pinned')) {
    db.exec('ALTER TABLE library_chat ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }

  if (!columns.has('workspace')) db.exec("ALTER TABLE library_chat ADD COLUMN workspace TEXT NOT NULL DEFAULT ''");
  if (!columns.has('nativeTools')) db.exec("ALTER TABLE library_chat ADD COLUMN nativeTools TEXT NOT NULL DEFAULT '{}'");
  if (!columns.has('debugMode')) db.exec('ALTER TABLE library_chat ADD COLUMN debugMode INTEGER NOT NULL DEFAULT 0');
  const summaryFields = 'id, agentId, title, executor, updatedAt, pinned';
  const summaries = db.prepare(`SELECT ${summaryFields} FROM library_chat ORDER BY updatedAt DESC, rowid DESC`);
  const get = db.prepare('SELECT * FROM library_chat WHERE id = ?');
  const put = db.prepare(`
    INSERT INTO library_chat (id, agentId, title, executor, updatedAt, turns, workspace, nativeTools, debugMode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET executor = excluded.executor, updatedAt = excluded.updatedAt, turns = excluded.turns
    RETURNING ${summaryFields}
  `);
  const rename = db.prepare('UPDATE library_chat SET title = ? WHERE id = ? RETURNING id');
  const pin = db.prepare('UPDATE library_chat SET pinned = ? WHERE id = ? RETURNING id');
  const updateWorkspace = db.prepare('UPDATE library_chat SET workspace = ? WHERE id = ?');
  const updateDebugMode = db.prepare('UPDATE library_chat SET debugMode = ? WHERE id = ?');
  const updateNativeTools = db.prepare('UPDATE library_chat SET nativeTools = ? WHERE id = ?');
  const updateMessages = db.prepare('UPDATE library_chat SET title = ?, turns = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM library_chat WHERE agentId = ?');

  function readSummary(row: Record<string, unknown>): ChatSummary {
    return {
      id: String(row.id), agentId: String(row.agentId), title: String(row.title),
      executor: row.executor as Executor, updatedAt: String(row.updatedAt), pinned: row.pinned === 1,
    };
  }

  function find(id: string) {
    const row = get.get(id);
    if (!row) return undefined;
    return {
      chat: readSummary(row), turns: JSON.parse(String(row.turns)) as StoredTurn[],
      workspace: row.workspace ? JSON.parse(String(row.workspace)) as ChatWorkspace : undefined,
      debugMode: row.debugMode === 1,
      nativeTools: JSON.parse(String(row.nativeTools)) as NativeToolPermissions,
    };
  }

  function save(chat: Omit<ChatSummary, 'pinned'>, turns: StoredTurn[], settings: ChatSettings = {}) {
    const row = put.get(chat.id, chat.agentId, chat.title, chat.executor, chat.updatedAt, JSON.stringify(turns),
      settings.workspace ? JSON.stringify(settings.workspace) : '', JSON.stringify(settings.nativeTools ?? {}), settings.debugMode ? '1' : '0');
    if (!row) throw new Error('Não foi possível salvar a conversa.');
    return readSummary(row);
  }

  function read(id: string) {
    const entry = find(id);
    if (!entry) throw new Error('Conversa não encontrada.');
    return { ...entry.chat, workspace: entry.workspace, debugMode: entry.debugMode, nativeTools: entry.nativeTools,
      turns: entry.turns.map(({ context: _context, ...turn }) => turn) };
  }

  return {
    list: () => summaries.all().map(readSummary),
    rename(id: string, input: string) {
      const title = input.trim().replace(/\s+/g, ' ');
      if (!title || title.length > 100) throw new Error('Informe um título com até 100 caracteres.');
      if (!rename.get(title, id)) throw new Error('Conversa não encontrada.');
    },
    pin(id: string, pinned: boolean) {
      if (!pin.get(pinned ? '1' : '0', id)) throw new Error('Conversa não encontrada.');
    },
    read,
    removeMessage(chatId: string, turnId: string, role: ChatMessageRole) {
      const entry = find(chatId);
      if (!entry) throw new Error('Conversa não encontrada.');
      const turn = entry.turns.find(item => item.id === turnId);
      if (!turn || (role === 'user' ? !turn.question : turn.replyDeleted)) throw new Error('Mensagem não encontrada.');
      const replacement: StoredTurn = role === 'user' ? { ...turn, question: '' } : {
        id: turn.id, question: turn.question, answer: '', executor: turn.executor, at: turn.at, sources: [], replyDeleted: true,
      };
      const turns = entry.turns.map(item => item.id === turnId ? replacement : item)
        .filter(item => item.question || !item.replyDeleted);
      const first = entry.turns.find(item => item.question);
      const updateTitle = role === 'user' && first?.id === turnId && entry.chat.title === titleFrom(turn.question);
      const title = updateTitle ? titleFrom(turns.find(item => item.question)?.question ?? '') : entry.chat.title;
      updateMessages.run(title, JSON.stringify(turns), chatId);
      return { chat: read(chatId), artifactsToRemove: role === 'assistant' && !!turn.artifacts?.length };
    },
    find,
    setDebugMode: (id: string, enabled: boolean) => updateDebugMode.run(enabled ? '1' : '0', id),
    setNativeTools: (id: string, tools: NativeToolPermissions) => updateNativeTools.run(JSON.stringify(tools), id),
    setWorkspace: (id: string, workspace?: ChatWorkspace) => updateWorkspace.run(workspace ? JSON.stringify(workspace) : '', id),
    append(id: string, agentId: string, prior: ReturnType<typeof find>, turn: Turn, context: ChatContext[], settings: ChatSettings) {
      const chat = {
        id, agentId, title: prior?.chat.title ?? titleFrom(turn.question), executor: turn.executor, updatedAt: turn.at,
      };
      return save(chat, [...(prior?.turns ?? []), { ...turn, context }], settings);
    },
    migrate(legacy: Record<string, Turn[]>, defaultExecutor: (agentId: string) => Executor) {
      for (const [agentId, turns] of Object.entries(legacy)) {
        const last = turns.at(-1);
        if (last) save({
          id: randomUUID(), agentId, title: titleFrom(turns[0].question),
          executor: last.executor ?? defaultExecutor(agentId), updatedAt: last.at,
        }, turns);
      }
    },
    removeByAgent: (id: string) => { remove.run(id); },
  };
}
