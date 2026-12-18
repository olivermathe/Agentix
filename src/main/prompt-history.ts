import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PromptEntry, PromptScope } from '../shared/contracts';
import { parseCardReference } from './azure';

export type PromptObserver = (
  input: Pick<PromptEntry, 'text' | 'profile' | 'outputSchema' | 'configuredModel'>,
) => (status: PromptEntry['status']) => void;

export type PromptContext = Pick<PromptEntry, 'runId' | 'executor' | 'step' | 'planVersion' | 'branch'>;

export function openPromptHistory(db: DatabaseSync, onChange: () => void, isClosing: () => boolean) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prompt_history (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      card_key TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS prompt_history_run ON prompt_history(run_id);
    CREATE INDEX IF NOT EXISTS prompt_history_card ON prompt_history(card_key);
    UPDATE prompt_history SET data = json_set(data, '$.status', 'interrupted')
    WHERE json_extract(data, '$.status') = 'running';
  `);

  const insert = db.prepare('INSERT INTO prompt_history (id, run_id, card_key, data) VALUES (?, ?, ?, ?)');
  const update = db.prepare('UPDATE prompt_history SET data = ? WHERE id = ?');
  const byRun = db.prepare('SELECT data FROM prompt_history WHERE run_id = ? ORDER BY rowid DESC');
  const byCard = db.prepare('SELECT data FROM prompt_history WHERE card_key = ? ORDER BY rowid DESC');

  function cardKey(reference: string) {
    const { id, organization } = parseCardReference(reference);
    return organization.toLowerCase() + ':' + id;
  }

  function observe(context: PromptContext, cardReference: string): PromptObserver {
    const key = cardKey(cardReference);
    return (input) => {
      if (isClosing()) throw new Error('O Agentix está sendo encerrado.');
      const entry: PromptEntry = {
        ...context, ...input, id: randomUUID(), startedAt: new Date().toISOString(), status: 'running',
      };
      insert.run(entry.id, entry.runId, key, JSON.stringify(entry));
      onChange();
      return (status) => {
        if (isClosing()) return;
        update.run(JSON.stringify({ ...entry, status }), entry.id);
        onChange();
      };
    };
  }

  function list(scope: PromptScope): PromptEntry[] {
    const rows = 'runId' in scope ? byRun.all(scope.runId) : byCard.all(cardKey(scope.cardReference));
    return rows.map((row) => JSON.parse(String(row.data)) as PromptEntry);
  }

  return { observe, list };
}
