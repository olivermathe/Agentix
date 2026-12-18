import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import { safeStorage } from 'electron';
import type { DatabaseSync } from 'node:sqlite';
import { azureMcpOrigin, type McpConnection, type McpDraft, type McpTool, type ToolInputs, type ToolResult } from '../shared/tools';
import { plainText } from './azure';
import { azurePrDiffTool, readAzurePrDiff } from './azure-pr-review';
import { mcpOAuth, type OAuthSession } from './mcp-oauth';
import { openStdioSessions, validateLocal } from './mcp-stdio';

interface StoredServer {
  id: string;
  name: string;
  url?: string;
  local?: McpDraft['local'];
  tools: McpTool[];
  oauth?: McpDraft['oauth'];
}

function validateEndpoint(address: string, authenticated: boolean): URL {
  const url = new URL(address);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const credentialInQuery = [...url.searchParams.keys()].some((key) => /^(access_token|token|api[-_]?key|secret|password|authorization)$/i.test(key));
  if (url.username || url.password || url.hash || credentialInQuery || !(
    url.protocol === 'https:' || (url.protocol === 'http:' && loopback && !authenticated)
  )) throw new Error('Use uma URL HTTPS de MCP e informe o token no campo próprio. HTTP sem credencial é aceito em localhost.');
  return url;
}

function redact(value: string, bearer: string) {
  if (!bearer) return value;
  return value.split(bearer).join('[credencial ocultada]');
}

function workItemContext(body: string) {
  // Azure DevOps can wrap the JSON in markers for untrusted work item content.
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  try {
    const { fields, relations, ...metadata } = JSON.parse(body.slice(start, end + 1));
    if (!fields || Array.isArray(fields) || typeof fields !== 'object') return body;
    for (const name of ['System.Description', 'Microsoft.VSTS.Common.AcceptanceCriteria', 'Microsoft.VSTS.TCM.ReproSteps']) {
      if (typeof fields[name] !== 'string') continue;
      const text = plainText(fields[name], 80001);
      fields[name] = text.length > 80000 ? text.slice(0, 80000) + '\n[Campo reduzido pelo Agentix.]' : text;
    }
    return body.slice(0, start) + JSON.stringify({ ...metadata, relations, fields }) + body.slice(end + 1);
  } catch { return body; }
}

async function withClient<T>(
  url: URL,
  bearer: string,
  outerSignal: AbortSignal | undefined,
  action: (client: Client, signal: AbortSignal, redactOutput: (value: string) => string) => Promise<T>,
  oauth?: { options: NonNullable<McpDraft['oauth']>; saved: OAuthSession; interactive: boolean; update(session: OAuthSession): void },
): Promise<T> {
  const timeout = AbortSignal.timeout(oauth?.interactive ? 180000 : 25000);
  const signal = outerSignal ? AbortSignal.any([outerSignal, timeout]) : timeout;
  const headers: Record<string, string> = {};
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (url.hostname === 'api.githubcopilot.com') headers['X-MCP-Readonly'] = 'true';
  const login = oauth ? mcpOAuth(url, oauth.options, oauth.saved, signal, oauth.interactive) : undefined;
  function redactOutput(value: string) {
    const output = redact(value, bearer);
    return login ? login.redact(output) : output;
  }

  function createTransport() {
    return new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
      authProvider: login?.provider,
      fetch: async (input, init) => {
        const destination = new URL(input instanceof Request ? input.url : String(input));
        const remote = destination.href !== url.href;
        const bearerHeader = new Headers(init?.headers).get('authorization')?.toLowerCase().startsWith('bearer ');
        if (remote && (!login || destination.protocol !== 'https:' || destination.username || destination.password ||
          bearerHeader || (url.origin === azureMcpOrigin && ![url.origin, 'https://login.microsoftonline.com'].includes(destination.origin)))) {
          throw new Error('O servidor MCP solicitou um endereço incompatível.');
        }
        const response = await fetch(input, {
          ...init, redirect: 'manual', signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
        });
        if (!login && (response.status === 401 || response.status === 403)) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`MCP retornou HTTP ${response.status}. Confira o token ou selecione OAuth se o servidor exigir login.`);
        }
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error('O servidor MCP retornou um redirecionamento. Use a URL final.');
        }
        return response;
      },
    });
  }

  async function attempt(transport: StreamableHTTPClientTransport) {
    const client = new Client({ name: 'agentix', version: '0.1.0' });
    try {
      await client.connect(transport, { signal, timeout: 25000 });
      return await action(client, signal, redactOutput);
    } finally {
      if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => undefined);
      await client.close().catch(() => undefined);
    }
  }

  try {
    const transport = createTransport();
    try {
      return await attempt(transport);
    } catch (problem) {
      const callback = login?.callbackFor(problem);
      if (!callback) throw problem;
      await transport.finishAuth(await callback);
      return await attempt(createTransport());
    }
  } catch (problem) {
    outerSignal?.throwIfAborted();
    if (timeout.aborted) throw new Error(oauth?.interactive ? 'O login OAuth ou a descoberta de ferramentas excedeu o tempo limite.' : 'O servidor MCP excedeu o tempo limite.');
    const message = problem instanceof Error ? problem.message : 'Falha na comunicação com o MCP.';
    if (login && !oauth?.options.clientId && /registration endpoint|dynamic client registration/i.test(message)) {
      throw new Error('O servidor de login exige um Client ID pré-registrado. Informe o Client ID no formulário MCP.');
    }
    throw new Error(redactOutput(message).slice(0, 1500));
  } finally {
    login?.stop();
    if (login && oauth && login.session() !== oauth.saved) oauth.update(login.session());
  }
}

export function openMcpCatalog(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS library_mcp (id TEXT PRIMARY KEY, definition TEXT NOT NULL, credential TEXT NOT NULL)');
  const rows = db.prepare('SELECT definition, credential FROM library_mcp ORDER BY rowid');
  const get = db.prepare('SELECT definition, credential FROM library_mcp WHERE id = ?');
  const put = db.prepare('INSERT INTO library_mcp (id, definition, credential) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, credential = excluded.credential');
  const deleteServer = db.prepare('DELETE FROM library_mcp WHERE id = ?');
  const pending = new Map<string, AbortController>();
  const operations = new Map<string, Promise<void>>();

  async function serialize<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const current = (operations.get(id) ?? Promise.resolve()).then(operation);
    const tail = current.then(() => undefined, () => undefined);
    operations.set(id, tail);
    try { return await current; }
    finally {
      if (operations.get(id) === tail) operations.delete(id);
    }
  }

  function decrypt(encrypted: string) {
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  }

  function requireSecureStorage() {
    if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('O armazenamento seguro do sistema está indisponível.');
    }
  }

  function encrypt(value: string) {
    requireSecureStorage();
    return safeStorage.encryptString(value).toString('base64');
  }
  const closed = new AbortController();
  const stdio = openStdioSessions();

  function saved(id: string) {
    const row = get.get(id);
    if (!row) return undefined;
    return { server: JSON.parse(String(row.definition)) as StoredServer, encrypted: String(row.credential) };
  }

  function entries() {
    return rows.all().map((row) => ({
      server: JSON.parse(String(row.definition)) as StoredServer, configured: !!row.credential,
    }));
  }

  function servers(): McpConnection[] {
    return entries().map(({ server, configured }) => ({
      id: server.id, name: server.name, url: server.url, local: server.local, oauth: server.oauth, credentialConfigured: configured,
    }));
  }

  function tools(): McpTool[] {
    return entries().flatMap(({ server }) => server.local?.kind === 'azure-devops'
      ? [...server.tools, azurePrDiffTool(server.id)] : server.tools);
  }

  async function discover(draft: McpDraft, token?: string) {
    if (pending.has(draft.id)) throw new Error('Já há uma descoberta em andamento para este servidor.');
    const controller = new AbortController();
    const signal = AbortSignal.any([closed.signal, controller.signal]);
    pending.set(draft.id, controller);
    try {
      await serialize(draft.id, () => refresh(draft, token, signal));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      pending.delete(draft.id);
    }
  }

  async function listTools(id: string, client: Client, signal: AbortSignal, redactOutput = (value: string) => value, readOnlyCatalog = false) {
    const found = new Map<string, McpTool>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { signal });
      for (const tool of page.tools) {
        if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name) || JSON.stringify(tool.inputSchema).length > 64_000) continue;
        found.set(tool.name, {
          id: 'mcp:' + id + ':' + tool.name, kind: 'mcp', serverId: id, remoteName: tool.name,
          name: redactOutput(tool.annotations?.title || tool.title || tool.name).slice(0, 120),
          description: redactOutput(tool.description ?? '').slice(0, 1800),
          inputSchema: JSON.parse(redactOutput(JSON.stringify(tool.inputSchema))),
          readOnly: tool.annotations?.readOnlyHint === true || readOnlyCatalog,
        });
      }
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 19)) throw new Error('O servidor excedeu o limite de páginas do catálogo.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return [...found.values()];
  }

  async function refresh(draft: McpDraft, token: string | undefined, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!/^[a-zA-Z0-9-]{1,100}$/.test(draft.id) || !draft.name.trim() || draft.name.length > 100 || (draft.url?.length ?? 0) > 2000) {
      throw new Error('Informe o nome e a URL do servidor MCP.');
    }
    const previous = saved(draft.id);
    if (draft.local) {
      const local = validateLocal(draft.local);
      if (previous && JSON.stringify(previous.server.local) !== JSON.stringify(local)) {
        throw new Error('Crie uma conexão nova para usar outro comando ou organização.');
      }
      const tools = await stdio.use(draft.id, local, signal, async (client, signal) => {
        const found = await listTools(draft.id, client, signal);
        if (local.kind === 'azure-devops') await stdio.verifyAzure(client, signal);
        return found;
      });
      signal.throwIfAborted();
      const server: StoredServer = { id: draft.id, name: draft.name.trim(), local, tools };
      put.run(server.id, JSON.stringify(server), '');
      return;
    }
    if (!draft.url?.trim()) throw new Error('Informe a URL do servidor MCP.');
    const entered = token?.trim() ?? '';
    if (entered && (entered.length > 4096 || !/^[a-zA-Z0-9._~+/=-]+$/.test(entered))) throw new Error('Token MCP inválido.');
    const clientId = draft.oauth?.clientId?.trim();
    if (clientId && (clientId.length > 2048 || /\s/.test(clientId))) throw new Error('Client ID OAuth inválido.');
    const oauth = draft.oauth ? { clientId: clientId || undefined } : undefined;
    if (oauth && entered) throw new Error('Escolha OAuth ou token Bearer para a conexão.');
    const previousCredential = previous?.encrypted ?? '';
    const bearer = oauth ? '' : entered || (!draft.clearCredential && previousCredential && !previous?.server.oauth ?
      decrypt(previousCredential) : '');
    const url = validateEndpoint(draft.url.trim(), !!oauth || !!bearer);
    if (url.origin === azureMcpOrigin && oauth && !clientId) throw new Error('Informe o Application (client) ID registrado no Microsoft Entra.');
    if (previous && previous.server.url !== url.href) throw new Error('Crie uma conexão nova para usar outro endereço MCP.');
    const sameOAuth = !!oauth && !!previous?.server.oauth && previous.server.oauth.clientId === oauth.clientId;
    let session: OAuthSession = sameOAuth && previousCredential ? JSON.parse(decrypt(previousCredential)) : {};
    if (draft.signInAgain) session = { client: session.client };
    if (oauth) requireSecureStorage();
    const registered = await withClient(url, bearer, signal, (client, signal, redactOutput) =>
      listTools(draft.id, client, signal, redactOutput, url.hostname === 'api.githubcopilot.com'), oauth ? {
      options: oauth, saved: session, interactive: true,
      update: (value) => {
        session = value;
        if (sameOAuth && previous && !draft.signInAgain && value.tokens && !signal.aborted) {
          put.run(draft.id, JSON.stringify(previous.server), encrypt(JSON.stringify(value)));
        }
      },
    } : undefined);
    signal.throwIfAborted();
    const server: StoredServer = { id: draft.id, name: draft.name.trim(), url: url.href, oauth, tools: registered };
    let encrypted = '';
    if (oauth && session.tokens) encrypted = encrypt(JSON.stringify(session));
    if (bearer) encrypted = entered ? encrypt(bearer) : previousCredential;
    put.run(server.id, JSON.stringify(server), encrypted);
  }

  async function run(tool: McpTool, parameters: ToolInputs, signal?: AbortSignal, report?: (label: string) => void): Promise<ToolResult> {
    return serialize(tool.serverId, () => call(tool, parameters, signal, report));
  }

  async function call(tool: McpTool, parameters: ToolInputs, signal?: AbortSignal, report?: (label: string) => void): Promise<ToolResult> {
    const requestSignal = signal ? AbortSignal.any([signal, closed.signal]) : closed.signal;
    requestSignal.throwIfAborted();
    const connection = saved(tool.serverId);
    const local = connection?.server.local;
    const diffTool = local?.kind === 'azure-devops' ? azurePrDiffTool(tool.serverId) : undefined;
    const current = diffTool?.id === tool.id ? diffTool : connection?.server.tools.find(({ id }) => id === tool.id);
    if (!connection || !current) throw new Error('A ferramenta MCP já não está disponível.');
    const options = { strict: false, validateFormats: false, ownProperties: true };
    const ajv = String(current.inputSchema.$schema ?? '').includes('draft-07') ? new Ajv(options) : new Ajv2020(options);
    const validate = ajv.compile(current.inputSchema);
    if (!validate(parameters)) throw new Error('Parâmetros MCP inválidos. ' + ajv.errorsText(validate.errors));
    if (current === diffTool && local?.kind === 'azure-devops') {
      return readAzurePrDiff(local.organization, parameters, requestSignal, report);
    }
    const { server, encrypted } = connection;
    const bearer = !server.oauth && encrypted ? decrypt(encrypted) : '';
    const invoke = async (client: Client, activeSignal: AbortSignal, redactOutput = (value: string) => value) => {
      const reply = await client.callTool({ name: current.remoteName, arguments: parameters }, undefined, {
        signal: activeSignal, timeout: server.local?.kind === 'azure-devops' ? 230000 : 25000,
      });
      const texts = 'content' in reply && Array.isArray(reply.content)
        ? reply.content.flatMap((item) => item.type === 'text' ? [item.text] : [])
        : [];
      const body = texts.join('\n\n') || ('structuredContent' in reply && reply.structuredContent ?
        JSON.stringify(reply.structuredContent, null, 2) : 'O MCP encerrou sem devolver conteúdo de texto.');
      const azure = server.local?.kind === 'azure-devops' || (server.url && new URL(server.url).origin === azureMcpOrigin);
      const singleWorkItem = azure && !reply.isError &&
        (current.remoteName === 'wit_get_work_item' || (current.remoteName === 'wit_work_item' && parameters.action === 'get'));
      const content = redactOutput(singleWorkItem && body.length > 24000 ? workItemContext(body) : body);
      const limit = singleWorkItem ? 120000 : 24000;
      return { status: reply.isError ? 502 : 200, body: content.length > limit
        ? content.slice(0, limit) + '\n[Resposta do MCP reduzida pelo Agentix.]' : content };
    };
    if (server.local) return stdio.use(server.id, server.local, requestSignal, invoke);
    if (!server.url) throw new Error('O endereço do MCP não está disponível.');
    return withClient(validateEndpoint(server.url, !!server.oauth || !!bearer), bearer, requestSignal, invoke, server.oauth ? {
      options: server.oauth,
      saved: encrypted ? JSON.parse(decrypt(encrypted)) : {},
      interactive: false,
      update: (value) => {
        if (!closed.signal.aborted) put.run(server.id, JSON.stringify(server), encrypt(JSON.stringify(value)));
      },
    } : undefined);
  }

  function remove(id: string) {
    if (operations.has(id)) throw new Error('Aguarde o término da operação antes de desconectar o MCP.');
    deleteServer.run(id);
    void stdio.stop(id);
  }

  return { servers, tools, discover, run, remove, cancel: (id: string) => pending.get(id)?.abort(), close: () => { closed.abort(); stdio.close(); } };
}
