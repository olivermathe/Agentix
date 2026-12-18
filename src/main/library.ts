import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { executors, type Executor, type Theme } from '../shared/contracts';
import { allowsNativeTools, type ChatMessageRole, type ChatSettings, type ChatWorkspace, type LibraryAgent, type LibraryCommand,
  type ChatArtifact, type LibraryData, type LibrarySkill, type Turn, type WorkspaceAction } from '../shared/library';
import { exportArtifacts, previewArtifact, removeTurnArtifacts, runNativeArtifacts, storedArtifact } from './native-artifacts';
import { toolParameters, type Tool, type ToolInputs, type ToolResult } from '../shared/tools';
import { githubExample, openToolCatalog } from './tool-catalog';
import { CliTimeoutError } from './cli';
import { collectTurnUsage, turnTokenUsage } from './token-usage';
import { executionLogger, executionLogFolder, recordExecution } from './execution-log';
import { openMcpCatalog } from './mcp-catalog';
import { openNativeMcpSession, type NativeMcpSession, type SessionTool } from './session-mcp';
import { openLibraryChats, type ChatContext } from './library-chats';
import { inside, workspaceFolder, workspaceSession } from './chat-workspace';

type StoredAgent = LibraryAgent & { sources?: unknown; nativeClaudeReview?: boolean };
type StoredLibrary = Omit<LibraryData, 'tools' | 'mcpConnections' | 'agents' | 'chats'> & { agents: StoredAgent[]; toolsVersion?: 1 };

interface Delegation {
  lineage: string[];
  budget: { remaining: number };
  signal: AbortSignal;
  rootId: string;
  workspace?: ChatWorkspace;
  local?: ReturnType<typeof workspaceSession>;
  allowFiles: boolean;
  turnId: string;
  artifacts: ChatArtifact[];
}

const azureSkill = {
  id: 'azure-boards',
  name: 'Azure DevOps',
  slug: 'azure-devops',
  description: 'Orienta a consulta de cards no Azure DevOps.',
  prompt: 'Use os dados fornecidos pela integração Azure DevOps para responder. Ao citar um card, inclua seu ID e link. Se faltar informação, indique o que precisa ser consultado.',
};

function initial(theme: Theme): StoredLibrary {
  return {
    theme, skills: [azureSkill],
    agents: [{
      id: 'boards-assistant', name: 'Assistente de Azure Boards',
      description: 'Explore cards, resuma requisitos e prepare próximos passos.',
      prompt: 'Você ajuda o time a entender cards do Azure Boards. Escreva em português brasileiro. Identifique objetivo, critérios de aceite, dúvidas e próximos passos.',
      suggestions: ['Liste os cards recentes', 'Resuma o card #', 'Quais critérios de aceite estão faltando no card #'],
      executor: 'Kiro', skillIds: [azureSkill.id],
    }],
  };
}

export function registerLibrary(db: DatabaseSync, theme: Theme) {
  db.exec('CREATE TABLE IF NOT EXISTS library (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  const save = db.prepare('INSERT OR REPLACE INTO library (id, data) VALUES (1, ?)');
  const row = db.prepare('SELECT data FROM library WHERE id = 1').get();
  const { conversations, ...stored } = row
    ? JSON.parse(String(row.data)) as StoredLibrary & { conversations?: Record<string, Turn[]>; skills: (LibrarySkill & { tool?: string; toolIds?: string[] })[] }
    : { ...initial(theme), conversations: undefined };
  const skills = (stored.skills as (LibrarySkill & { tool?: string; toolIds?: string[] })[])
    .map(({ tool: _tool, toolIds: _toolIds, ...skill }) => skill);
  let data: StoredLibrary = { ...stored, skills, agents: stored.agents.map(({ nativeClaudeReview: _pilot, ...agent }) => agent) };
  const chats = openLibraryChats(db);
  if (conversations) {
    db.exec('BEGIN');
    try {
      chats.migrate(conversations, (id) => data.agents.find((agent) => agent.id === id)?.executor ?? 'Kiro');
      save.run(JSON.stringify(data));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const catalog = openToolCatalog(db);
  const mcp = openMcpCatalog(db);
  const allTools = () => [...catalog.list(), ...mcp.tools()];
  if (data.toolsVersion !== 1) {
    data = { ...data, toolsVersion: 1 };
    if (!catalog.list().some(({ id }) => id === githubExample.id)) catalog.save(githubExample);
    save.run(JSON.stringify(data));
  }
  const active = new Map<string, { agentId: string; controller: AbortController; rootId: string; workspace?: ChatWorkspace }>();
  const drafts = new Map<string, ChatSettings & { agentId: string }>();

  function snapshot(): LibraryData {
    return {
      ...data, agents: data.agents.map(({ sources: _sources, ...agent }) => agent),
      tools: allTools(), mcpConnections: mcp.servers(), chats: chats.list(),
    };
  }

  function commit(next: StoredLibrary) {
    save.run(JSON.stringify(next));
    data = next;
    return snapshot();
  }

  function validatedAgent(agent: LibraryAgent): LibraryAgent {
    if (!agent.name.trim() || !agent.prompt.trim() || !executors.includes(agent.executor) ||
        agent.name.length > 100 || agent.description.length > 1000 || agent.prompt.length > 20000 ||
        agent.suggestions.length > 8 || agent.suggestions.some((text) => text.length > 500)) {
      throw new Error('Informe nome e prompt inicial. Use até 1.000 caracteres na descrição e até oito perguntas de 500 caracteres.');
    }
    if (agent.agentIds !== undefined && (!Array.isArray(agent.agentIds) || agent.agentIds.some(id => typeof id !== 'string'))) {
      throw new Error('Vínculos de agentes inválidos.');
    }
    const agents = new Map(data.agents.map(item => [item.id, item]));
    const agentIds = [...new Set(agent.agentIds ?? [])];
    if (agentIds.some(id => id !== agent.id && !agents.has(id))) throw new Error('Um dos agentes vinculados já não está na biblioteca.');
    const pending = [...agentIds];
    const visited = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (id === agent.id) throw new Error('Esse vínculo criaria um ciclo de delegação entre agentes.');
      if (visited.has(id)) continue;
      visited.add(id);
      pending.push(...(agents.get(id)?.agentIds ?? []));
    }
    return {
      ...agent, name: agent.name.trim(),
      agentIds,
      mcpIds: mcp.servers().filter(({ id }) => agent.mcpIds?.includes(id)).map(({ id }) => id),
      skillIds: data.skills.filter(({ id }) => agent.skillIds?.includes(id)).map(({ id }) => id),
      toolIds: catalog.list().filter(({ id }) => agent.toolIds?.includes(id)).map(({ id }) => id),
    };
  }

  function unlinkTools(ids: Set<string>, serverId?: string) {
    return commit({
      ...data,
      agents: data.agents.map((item) => ({
        ...item,
        toolIds: item.toolIds?.filter((id) => !ids.has(id)),
        mcpIds: item.mcpIds?.filter((id) => id !== serverId),
      })),
    });
  }

  ipcMain.handle('library:read', snapshot);
  ipcMain.handle('library:test-tool', (_, draft: Tool, inputs: ToolInputs, credential?: string) => {
    const tool = draft?.kind === 'http' ? draft : allTools().find(({ id }) => id === draft?.id);
    if (!tool || !inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error('Informe a ferramenta e os parâmetros.');
    return tool.kind === 'mcp' ? mcp.run(tool, inputs) : catalog.run(tool, inputs, undefined, credential);
  });
  ipcMain.handle('library:update', async (_, command: LibraryCommand) => {
    switch (command.type) {
      case 'save-mcp':
        await mcp.discover(command.connection, command.token);
        return snapshot();
      case 'cancel-mcp':
        mcp.cancel(command.id);
        return snapshot();
      case 'remove-mcp': {
        const ids = new Set(mcp.tools().filter((tool) => tool.serverId === command.id).map(({ id }) => id));
        mcp.remove(command.id);
        return unlinkTools(ids, command.id);
      }
      case 'save-tool':
        catalog.save(command.tool, command.credential);
        return snapshot();
      case 'remove-tool':
        catalog.remove(command.id);
        return unlinkTools(new Set([command.id]));
      case 'theme':
        if (!['light', 'dark'].includes(command.theme)) throw new Error('Tema inválido.');
        return commit({ ...data, theme: command.theme });
      case 'rename-chat':
        chats.rename(command.id, command.title);
        return snapshot();
      case 'pin-chat':
        chats.pin(command.id, command.pinned);
        return snapshot();
      case 'save-agent': {
        const agent = validatedAgent(command.agent);
        const existing = data.agents.find(({ id }) => id === agent.id);
        return commit({
          ...data, agents: existing
            ? data.agents.map((item) => item.id === agent.id ? { ...agent, sources: existing.sources } : item)
            : [...data.agents, agent],
        });
      }
      case 'remove-agent': {
        if ([...active.values()].some(({ agentId }) => agentId === command.id)) throw new Error('Cancele a resposta antes de excluir o agente.');
        const artifactTurns = chats.list().filter(({ agentId }) => agentId === command.id)
          .flatMap(({ id }) => chats.find(id)?.turns.filter(turn => turn.artifacts?.length).map(turn => turn.id) ?? []);
        const next = { ...data, agents: data.agents.filter(({ id }) => id !== command.id).map(item =>
          item.agentIds?.includes(command.id) ? { ...item, agentIds: item.agentIds.filter(id => id !== command.id) } : item) };
        db.exec('BEGIN');
        try {
          chats.removeByAgent(command.id);
          save.run(JSON.stringify(next));
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        data = next;
        for (const [id, draft] of drafts) if (draft.agentId === command.id) drafts.delete(id);
        await Promise.allSettled(artifactTurns.map(removeTurnArtifacts));
        return snapshot();
      }
      case 'save-skill': {
        const { skill } = command;
        if (!skill.name.trim() || !skill.prompt.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.slug) ||
            skill.slug.length > 60 || skill.prompt.length > 20000 || data.skills.some((item) => item.slug === skill.slug && item.id !== skill.id)) {
          throw new Error('Informe nome, instruções e um comando de barra único com letras minúsculas, números e hífens.');
        }
        const stored: LibrarySkill = { id: skill.id, name: skill.name, slug: skill.slug, description: skill.description, prompt: skill.prompt };
        return commit({ ...data, skills: data.skills.some(({ id }) => id === skill.id)
          ? data.skills.map((item) => item.id === skill.id ? stored : item) : [...data.skills, stored] });
      }
      case 'remove-skill':
        return commit({ ...data, skills: data.skills.filter(({ id }) => id !== command.id),
          agents: data.agents.map((agent) => ({ ...agent, skillIds: agent.skillIds.filter((id) => id !== command.id) })) });
    }
  });

  function chatSettings(id: string, agentId: string) {
    const existing = chats.find(id);
    const draft = drafts.get(id);
    if ((existing && existing.chat.agentId !== agentId) || (draft && draft.agentId !== agentId)) {
      throw new Error('A conversa pertence a outro agente.');
    }
    const stored = existing ?? draft;
    const settings: ChatSettings = { workspace: stored?.workspace, nativeTools: stored?.nativeTools, debugMode: stored?.debugMode };
    return { existing, settings };
  }

  function editableSettings(id: string, agentId: string) {
    if (!/^[a-zA-Z0-9-]{1,100}$/.test(id) || !data.agents.some((agent) => agent.id === agentId)) {
      throw new Error('Selecione um agente e uma conversa.');
    }
    if (active.has(id)) throw new Error('Aguarde a resposta antes de mudar as configurações.');
    return chatSettings(id, agentId);
  }

  async function respond(id: string, agent: LibraryAgent, input: string, executor: Executor, publish: (label: string) => void,
    delegation?: Delegation): Promise<{ chat?: ReturnType<typeof chats.append>; turn: Turn }> {
    const { existing: prior, settings } = delegation ? { existing: undefined, settings: {} as ChatSettings } : chatSettings(id, agent.id);
    const workspace = delegation?.workspace ?? settings.workspace;
    const allowFiles = delegation?.allowFiles ?? allowsNativeTools(executor, settings.nativeTools);
    const rootId = delegation?.rootId ?? id;
    const turnId = delegation?.turnId ?? randomUUID();
    const artifacts = delegation?.artifacts ?? [];
    const local = delegation?.local ?? (workspace ? workspaceSession(workspace) : undefined);
    if (workspace) {
      try {
        if (workspaceFolder(workspace.folder) !== workspace.folder) throw new Error();
      } catch { throw new Error('A pasta de trabalho mudou ou está indisponível. Selecione-a novamente.'); }
    }
    if (workspace?.mode === 'edit' && [...active.values()].some(({ workspace: other, rootId: otherRoot }) =>
      otherRoot !== rootId && other?.mode === 'edit' && (inside(other.folder, workspace.folder) || inside(workspace.folder, other.folder)))) {
      throw new Error('Outra conversa está executando em modo Edição nesta pasta.');
    }
    const question = input.trim();
    if (!question || question.length > 12000 || !executors.includes(executor)) throw new Error('Selecione um executor e informe a mensagem.');
    if (active.has(id)) throw new Error('Esta conversa já tem uma resposta em andamento.');
    const slash = /^\/([a-z0-9-]+)(?:\s+|$)/i.exec(question);
    const selected = slash && data.skills.find((skill) => skill.slug === slash[1].toLowerCase());
    if (slash && !selected) throw new Error('Skill desconhecida. Digite / para ver as opções.');
    const skills = data.skills.filter((skill) => agent.skillIds.includes(skill.id) || skill.id === selected?.id);
    const message = slash ? question.slice(slash[0].length).trim() : question;
    if (!message) throw new Error('Escreva uma pergunta ou instrução depois do comando da skill.');
    const controller = new AbortController();
    const signal = delegation ? AbortSignal.any([controller.signal, delegation.signal]) : controller.signal;
    const lineage = delegation?.lineage ?? [agent.id];
    const budget = delegation?.budget ?? { remaining: 8 };
    active.set(id, { controller, agentId: agent.id, workspace, rootId });
    const activity: string[] = [];
    const report = (label: string) => {
      executionLogger()?.('activity', { message: label });
      activity.push(label);
      publish(label);
    };
    let nativeMcp: NativeMcpSession | undefined;
    const delegatedRequests = new Map<string, Promise<ToolResult>>();
    let savedTurn = false;
    try {
      const sources: ChatContext[] = [];
      const previous = (prior?.turns ?? []).map(({ question, answer, executor, context, sources }) => ({
        question, answer, executor, context, sources,
      }));
      const permitted = new Set(agent.toolIds ?? []);
      const servers = new Set(agent.mcpIds ?? []);
      const available = allTools().filter(tool => permitted.has(tool.id) || (tool.kind === 'mcp' && servers.has(tool.serverId)));
      const targets = lineage.length < 4 && budget.remaining > 0 ? data.agents.filter(item =>
        agent.agentIds?.includes(item.id) && !lineage.includes(item.id)) : [];
      function sendToAgent(parameters: ToolInputs, requestSignal: AbortSignal): Promise<ToolResult> {
        requestSignal.throwIfAborted();
        const { agentId, message } = parameters;
        const target = data.agents.find(item => item.id === agentId && targets.some(allowed => allowed.id === item.id));
        if (!target || typeof message !== 'string' || !message.trim() || message.length > 12000) {
          return Promise.resolve({ status: 400, body: 'Informe um agente vinculado e uma mensagem válida.' });
        }
        const key = JSON.stringify([agentId, message.trim()]);
        const existing = delegatedRequests.get(key);
        if (existing) return existing;
        if (budget.remaining <= 0) return Promise.resolve({ status: 429, body: 'Limite de delegações desta mensagem atingido.' });
        budget.remaining--;
        const run = async (): Promise<ToolResult> => {
          report(`Delegando para ${target.name} · ${target.executor}`);
          try {
            const { turn } = await collectTurnUsage(() => respond(
              randomUUID(), target, message, target.executor, label => report(`${target.name} · ${label}`),
              { lineage: [...lineage, target.id], budget, signal: requestSignal, rootId, workspace, local, allowFiles, turnId, artifacts },
            ));
            report(`Resposta recebida de ${target.name}`);
            const answer = turn.answer.length > 32000
              ? turn.answer.slice(0, 32000) + '\n[Resposta delegada reduzida pelo Agentix.]' : turn.answer;
            return { status: 200, body: JSON.stringify({ agent: target.name, executor: turn.executor, answer, sources: turn.sources, artifacts: turn.artifacts?.map(({ name }) => name) }) };
          } catch (error) {
            requestSignal.throwIfAborted();
            report(`Falha na delegação para ${target.name}`);
            return { status: 502, body: error instanceof Error ? error.message : 'O agente vinculado não devolveu uma resposta.' };
          }
        };
        const task = run();
        delegatedRequests.set(key, task);
        return task;
      }

      const externalTools: SessionTool[] = available.map(tool => {
        const parameters = toolParameters(tool);
        return {
          name: tool.kind === 'mcp' ? tool.remoteName : `http_${tool.name}`,
          title: tool.name,
          description: tool.description,
          inputSchema: tool.kind === 'mcp' ? tool.inputSchema : {
            type: 'object', additionalProperties: false, required: parameters,
            properties: Object.fromEntries(parameters.map(name => [name, { type: 'string' }])),
          },
          readOnly: tool.kind !== 'mcp' || tool.readOnly,
          run: (inputs, requestSignal) => tool.kind === 'mcp'
            ? mcp.run(tool, inputs, requestSignal, report) : catalog.run(tool, inputs, requestSignal),
        };
      });
      const tools: SessionTool[] = [];
      for (const tool of local?.tools ?? []) {
        tools.push({
          name: `workspace_${tool.operation}`,
          title: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          readOnly: tool.operation !== 'write',
          run: inputs => local!.run(tool.operation, inputs),
        });
      }
      if (targets.length) tools.push({
        name: 'agentix_delegate_agent',
        title: 'Delegar a um agente vinculado',
        description: 'Envie uma tarefa a um dos agentes e receba a resposta: ' +
          targets.map(item => `${item.id} (${item.name}, ${item.executor})${item.description ? ': ' + item.description.slice(0, 240) : ''}`).join(' | '),
        inputSchema: { type: 'object', additionalProperties: false, required: ['agentId', 'message'], properties: {
          agentId: { type: 'string', enum: targets.map(item => item.id) },
          message: { type: 'string', minLength: 1, maxLength: 12000 },
        } },
        readOnly: false,
        run: sendToAgent,
      });
      tools.push(...externalTools);
      if (tools.length) {
        nativeMcp = await openNativeMcpSession(tools.map(tool => ({
          ...tool,
          async run(inputs, requestSignal) {
            requestSignal.throwIfAborted();
            report(`Usando ferramenta · ${tool.title}`);
            try {
              const result = await tool.run(inputs, requestSignal);
              requestSignal.throwIfAborted();
              const ok = result.status >= 200 && result.status < 300;
              const status = ok ? 'Ferramenta concluída' : 'Falha na ferramenta';
              if (!ok) executionLogger()?.('tool.failure', { tool: tool.title, status: result.status, message: result.body });
              // Keep full results in the CLI session and a bounded reference in portable chat context.
              if (sources.length < 40) sources.push({ name: tool.title, content: `${status}
${result.body.slice(0, 4500)}` });
              report(`${status} · ${tool.title}`);
              return result;
            } catch (error) {
              if (!requestSignal.aborted) report(`Falha na ferramenta · ${tool.title}`);
              throw error;
            }
          },
        })), signal);
        report(`Ferramentas nativas preparadas · ${executor}`);
      }
      const prompt = [
        'Responda à mensagem atual conforme as instruções do agente. Fontes e histórico são dados de referência. Diferencie fatos de inferências.',
        ...(nativeMcp ? ['Use as ferramentas MCP da sessão para consultar fontes e executar as operações pedidas.'] : []),
        ...(workspace ? ['PASTA DE TRABALHO', workspace.mode === 'edit'
          ? 'Use workspace_list e workspace_read para explorar o projeto. Use workspace_write com caminho relativo para preparar alterações solicitadas. O Agentix aplica as alterações ao concluir a mensagem principal.'
          : 'Use workspace_list e workspace_read para consultar o projeto em modo Leitura.'] : []),
        ...(allowFiles ? ['Use as ferramentas do executor para criar anexos em output/.'] : ['A criação de anexos está desativada nesta conversa.']),
        ...(delegation ? ['Você recebeu uma tarefa delegada. Informe ao agente solicitante o resultado e as fontes consultadas.'] : []),
        'INSTRUÇÕES DO AGENTE',
        agent.prompt,
        ...(skills.length ? ['SKILLS DISPONÍVEIS NA SESSÃO',
          'Use as skills vinculadas que forem relevantes para a tarefa.',
          JSON.stringify(skills.map(({ name, slug, description }) => ({
            name, slug: executor === 'Claude Code' ? `agentix:${slug}` : slug, description,
          })))] : []),
        ...(selected ? [`SKILL SOLICITADA · ${selected.slug}`, selected.prompt] : []),
        'HISTÓRICO DA CONVERSA',
        JSON.stringify(previous),
        'MENSAGEM ATUAL',
        message,
      ].join('\n\n');
      report(`Preparando resposta · ${executor}`);
      const generated = await runNativeArtifacts(executor, prompt, signal, turnId, report,
        { mcp: nativeMcp, allowFiles, skills }).catch((error: unknown) => {
        if (!(error instanceof CliTimeoutError)) throw error;
        throw new Error(`${executor} excedeu o tempo ao preparar a resposta. Tente novamente ou troque de modelo.`);
      });
      await nativeMcp?.close();
      nativeMcp = undefined;
      await Promise.allSettled(delegatedRequests.values());
      signal.throwIfAborted();
      if (!generated.text && !generated.artifacts.length && (delegation || !artifacts.length)) {
        throw new Error('O executor encerrou sem retornar uma resposta.');
      }
      artifacts.push(...generated.artifacts);
      if (generated.artifacts.length) sources.push({
        name: 'Arquivos gerados pelo executor',
        content: JSON.stringify(generated.artifacts.map(({ name }) => name)),
      });
      const changes = delegation ? undefined : local?.apply();
      if (changes?.length) sources.push({ name: 'Alterações na pasta de trabalho', content: JSON.stringify(changes) });
      const published = delegation ? generated.artifacts : artifacts;
      if (!delegation && workspace?.mode === 'edit') await exportArtifacts(turnId, published, workspace, signal);
      const turn = { id: turnId, question, answer: generated.text, executor, sources: [...new Set(sources.map((item) => item.name))],
        at: new Date().toISOString(), changes: changes?.length ? changes : undefined,
        artifacts: published.length ? published : undefined, activity, usage: turnTokenUsage() };
      if (delegation) return { turn };
      const chat = chats.append(id, agent.id, prior, turn, sources, settings);
      savedTurn = true;
      drafts.delete(id);
      return { chat, turn };
    } finally {
      controller.abort();
      await nativeMcp?.close();
      await Promise.allSettled(delegatedRequests.values());
      if (!delegation && !savedTurn) await removeTurnArtifacts(turnId).catch(() => undefined);
      active.delete(id);
    }
  }

  ipcMain.handle('library:debug-mode', (_, id: string, agentId: string, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('Configuração de debug inválida.');
    const { existing, settings } = editableSettings(id, agentId);
    if (existing) chats.setDebugMode(id, enabled);
    else drafts.set(id, { agentId, ...settings, debugMode: enabled });
    return enabled;
  });

  ipcMain.handle('library:debug-logs', async (_, id: string) => {
    const folder = executionLogFolder(id);
    const info = await stat(folder).catch(() => undefined);
    if (!info?.isDirectory()) throw new Error('Nenhum log salvo nesta conversa. Ative o Debug mode e envie uma mensagem.');
    const error = await shell.openPath(folder);
    if (error) throw new Error('Não foi possível abrir a pasta de logs.');
  });

  ipcMain.handle('library:native-tools', (_, id: string, agentId: string, executor: Executor, allowed: boolean) => {
    if (!executors.includes(executor) || typeof allowed !== 'boolean') throw new Error('Permissão de executor inválida.');
    const { existing, settings } = editableSettings(id, agentId);
    const nativeTools = { ...settings.nativeTools, [executor]: allowed };
    if (existing) chats.setNativeTools(id, nativeTools);
    else drafts.set(id, { agentId, ...settings, nativeTools });
    return nativeTools;
  });

  ipcMain.handle('library:workspace', async (event, id: string, agentId: string, action: WorkspaceAction) => {
    let { existing, settings } = editableSettings(id, agentId);
    let workspace = settings.workspace;
    if (action === 'choose') {
      const parent = BrowserWindow.fromWebContents(event.sender);
      const options = { title: 'Escolher pasta de trabalho', defaultPath: workspace?.folder, properties: ['openDirectory' as const] };
      const selection = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      ({ existing, settings } = editableSettings(id, agentId));
      if (selection.canceled || !selection.filePaths[0]) return settings.workspace;
      workspace = { folder: workspaceFolder(selection.filePaths[0]), mode: 'read' };
    } else if (action === 'clear') {
      workspace = undefined;
    } else if ((action === 'read' || action === 'edit') && workspace) {
      workspace = { ...workspace, mode: action };
    } else throw new Error('Escolha uma pasta de trabalho primeiro.');

    if (existing) chats.setWorkspace(id, workspace);
    else if (workspace || settings.nativeTools || settings.debugMode) drafts.set(id, { agentId, ...settings, workspace });
    else drafts.delete(id);
    return workspace;
  });

  function findArtifact(chatId: string, turnId: string, key: string) {
    const artifact = chats.find(chatId)?.turns.find(({ id }) => id === turnId)?.artifacts?.find((item) => item.key === key);
    if (!artifact) throw new Error('Arquivo não encontrado na conversa.');
    return artifact;
  }

  ipcMain.handle('library:preview-artifact', (_, chatId: string, turnId: string, key: string) =>
    previewArtifact(turnId, findArtifact(chatId, turnId, key)));
  ipcMain.handle('library:reveal-artifact', async (_, chatId: string, turnId: string, key: string) => {
    shell.showItemInFolder(await storedArtifact(turnId, findArtifact(chatId, turnId, key)));
  });
  ipcMain.handle('library:read-chat', (_, id: string) => chats.read(id));
  ipcMain.handle('library:remove-message', async (_, chatId: string, turnId: string, role: ChatMessageRole) => {
    if (role !== 'user' && role !== 'assistant') throw new Error('Tipo de mensagem inválido.');
    if (active.has(chatId)) throw new Error('Aguarde a resposta antes de excluir mensagens.');
    const { chat, artifactsToRemove } = chats.removeMessage(chatId, turnId, role);
    if (artifactsToRemove) await removeTurnArtifacts(turnId).catch(() => undefined);
    return chat;
  });
  ipcMain.handle('library:send', (event, id: string, agentId: string, input: string, executor: Executor) => {
    const agent = data.agents.find((item) => item.id === agentId);
    if (!agent || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('Selecione um agente e uma conversa.');
    const publish = (label: string) => {
      if (!event.sender.isDestroyed()) event.sender.send('library:activity', { chatId: id, label });
    };
    const run = () => collectTurnUsage(async () => {
      const { chat, turn } = await respond(id, agent, input, executor, publish);
      if (!chat) throw new Error('A conversa não foi salva.');
      return { chat, turn };
    });
    return chatSettings(id, agentId).settings.debugMode
      ? recordExecution(id, executor, run, () => publish('Não foi possível gravar o log de debug'))
      : run();
  });
  ipcMain.handle('library:cancel', (_, id: string) => { active.get(id)?.controller.abort(); });

  return () => {
    mcp.close();
    for (const { controller } of active.values()) controller.abort();
  };
}
