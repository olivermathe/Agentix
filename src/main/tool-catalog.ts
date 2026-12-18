import { safeStorage } from 'electron';
import type { DatabaseSync } from 'node:sqlite';
import { azureCardTool, azureRecentTool, toolParameters, type HttpTool, type Tool, type ToolInputs, type ToolResult } from '../shared/tools';
import { fetchAzureCard, listAzureCards } from './azure';

const builtins: Tool[] = [
  { id: azureCardTool, kind: 'azure-card', name: 'Azure DevOps · Consultar card',
    description: 'Busca um item do Azure Boards pelo ID ou pelo link. Parâmetro reference.' },
  { id: azureRecentTool, kind: 'azure-recent', name: 'Azure DevOps · Listar cards recentes',
    description: 'Lista os últimos cards atualizados em StixFidelidade / Projetos.' },
];

export const githubExample: HttpTool = {
  id: 'github-repository', kind: 'http', name: 'GitHub · Consultar repositório',
  description: 'Retorna informações de um repositório GitHub. Informe owner e repo.',
  url: 'https://api.github.com/repos/{owner}/{repo}', auth: { kind: 'none' },
};

function templateOrigin(tool: HttpTool): string {
  if (tool.url.length > 2000 || /[\s\\\x00-\x1f]/.test(tool.url)) throw new Error('Informe uma URL HTTP ou HTTPS válida.');
  const authority = /^https?:\/\/[^/?#]+/i.exec(tool.url)?.[0];
  if (!authority || /[{}]/.test(authority)) throw new Error('Use um domínio fixo e coloque os parâmetros no caminho ou na query.');
  const sanitized = tool.url.replace(/\{[a-zA-Z][a-zA-Z0-9_]*\}/g, 'param');
  if (/[{}#]/.test(sanitized)) throw new Error('Use parâmetros como {owner} e uma URL sem fragmentos.');
  const url = new URL(sanitized);
  if (url.username || url.password) throw new Error('Use o campo de autenticação para as credenciais da API.');
  if (tool.auth.kind !== 'none' && url.protocol !== 'https:') throw new Error('Use HTTPS para enviar credenciais.');
  return url.origin;
}

function validateHttpTool(tool: HttpTool): HttpTool {
  if (tool.kind !== 'http' || !/^[a-zA-Z0-9-]{1,100}$/.test(tool.id) || builtins.some((item) => item.id === tool.id)) {
    throw new Error('Ferramenta HTTP inválida.');
  }
  if (!tool.name.trim() || tool.name.length > 100 || !tool.description.trim() || tool.description.length > 1500) {
    throw new Error('Informe um nome e uma descrição de quando usar a ferramenta.');
  }
  const auth = tool.auth;
  if (!auth || !['none', 'bearer', 'header'].includes(auth.kind) || (auth.kind === 'header' &&
      (!/^[a-z][a-z0-9-]{0,63}$/i.test(auth.name) ||
       /^(host|cookie|connection|transfer-encoding|content-length|accept|user-agent|proxy-|sec-)/i.test(auth.name)))) {
    throw new Error('Informe um cabeçalho de autenticação válido, como X-API-Key.');
  }
  const normalized: HttpTool = { id: tool.id, kind: 'http', name: tool.name.trim(), description: tool.description.trim(),
    url: tool.url.trim(), auth: auth.kind === 'header' ? { kind: 'header', name: auth.name.toLowerCase() } : { kind: auth.kind } };
  templateOrigin(normalized);
  if (toolParameters(normalized).length > 10) throw new Error('Use até dez parâmetros na URL.');
  return normalized;
}

function buildUrl(tool: HttpTool, inputs: ToolInputs) {
  const origin = templateOrigin(tool);
  const address = tool.url.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (_, key: string) => {
    const value = Object.hasOwn(inputs, key) ? inputs[key] : undefined;
    if (typeof value !== 'string' || !value.trim() || value.length > 500 || value === '.' || value === '..') {
      throw new Error(`Informe um valor válido para ${key}.`);
    }
    return encodeURIComponent(value);
  });
  const url = new URL(address);
  if (url.origin !== origin) throw new Error('O endereço resultante mudou o domínio configurado.');
  return url;
}

async function boundedBody(response: Response, redact: (text: string) => string) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  try {
    const decoder = new TextDecoder();
    let body = '';
    let remaining = 24_000;
    while (remaining > 0) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const slice = chunk.value.subarray(0, remaining);
      body += decoder.decode(slice, { stream: true });
      remaining -= slice.length;
    }
    body = redact(body + decoder.decode());
    if (remaining === 0) return body + '\n[Resposta abreviada.]';
    try { return JSON.stringify(JSON.parse(body), null, 2).slice(0, 24_000); }
    catch { return body; }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function openToolCatalog(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS library_tools (id TEXT PRIMARY KEY, definition TEXT NOT NULL, credential TEXT NOT NULL)`);
  const rows = db.prepare('SELECT definition, credential FROM library_tools ORDER BY rowid');
  const get = db.prepare('SELECT definition, credential FROM library_tools WHERE id = ?');
  const put = db.prepare('INSERT INTO library_tools (id, definition, credential) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, credential = excluded.credential');
  const removeRow = db.prepare('DELETE FROM library_tools WHERE id = ?');
  function list(): Tool[] {
    return [...builtins, ...rows.all().map((row) => ({
      ...(JSON.parse(String(row.definition)) as HttpTool), credentialConfigured: !!row.credential,
    }))];
  }

  function existingCredential(tool: HttpTool): string {
    const row = get.get(tool.id);
    if (!row?.credential) return '';
    const previous = JSON.parse(String(row.definition)) as HttpTool;
    if (templateOrigin(previous) !== templateOrigin(tool) || JSON.stringify(previous.auth) !== JSON.stringify(tool.auth)) return '';
    return String(row.credential);
  }

  function credential(tool: HttpTool, supplied?: string): string {
    if (tool.auth.kind === 'none') return '';
    const provided = supplied?.trim();
    if (provided && (provided.length > 4096 || /[\r\n\x00]/.test(provided))) throw new Error('Credencial inválida.');
    if (provided) return provided;
    const stored = existingCredential(tool);
    if (!stored) throw new Error('Informe a credencial da ferramenta para este domínio e tipo de autenticação.');
    return safeStorage.decryptString(Buffer.from(stored, 'base64'));
  }

  function save(draft: HttpTool, supplied?: string) {
    const tool = validateHttpTool(draft);
    let encrypted = '';
    if (tool.auth.kind !== 'none') {
      if (supplied?.trim()) {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('O armazenamento seguro do sistema está indisponível.');
        encrypted = safeStorage.encryptString(credential(tool, supplied)).toString('base64');
      } else {
        encrypted = existingCredential(tool);
        if (!encrypted) throw new Error('Informe a credencial da ferramenta.');
      }
    }
    put.run(tool.id, JSON.stringify(tool), encrypted);
  }

  function remove(id: string) {
    if (builtins.some((tool) => tool.id === id)) throw new Error('Esta ferramenta faz parte da integração do Azure DevOps.');
    removeRow.run(id);
  }

  async function run(draft: Tool, inputs: ToolInputs, signal?: AbortSignal, supplied?: string): Promise<ToolResult> {
    const deadline = AbortSignal.timeout(20000);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    if (draft.kind === 'azure-card') {
      return { status: 200, body: JSON.stringify(await fetchAzureCard(typeof inputs.reference === 'string' ? inputs.reference : '', requestSignal), null, 2) };
    }
    if (draft.kind === 'azure-recent') {
      return { status: 200, body: JSON.stringify(await listAzureCards(requestSignal), null, 2) };
    }
    if (draft.kind !== 'http') throw new Error('Ferramenta desconhecida.');
    const tool = validateHttpTool(draft);
    const url = buildUrl(tool, inputs);
    const secret = credential(tool, supplied);
    const headers = new Headers({ Accept: 'application/json, text/plain, application/xml', 'User-Agent': 'Agentix' });
    if (tool.auth.kind === 'bearer') headers.set('Authorization', 'Bearer ' + secret);
    if (tool.auth.kind === 'header') headers.set(tool.auth.name, secret);
    let response: Response;
    try {
      response = await fetch(url, { method: 'GET', redirect: 'manual', headers, signal: requestSignal });
    } catch {
      signal?.throwIfAborted();
      throw new Error(deadline.aborted ? 'A API excedeu o tempo limite.' : 'Não foi possível conectar à API.');
    }
    const secretForms = secret ? new Set([secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]) : [];
    const redact = (text: string) => {
      for (const form of secretForms) text = text.split(form).join('[credencial ocultada]');
      return text;
    };
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status, body: 'A API redirecionou a requisição. Cadastre a URL final para consultá-la.' };
    }
    return { status: response.status, body: await boundedBody(response, redact) };
  }

  return { list, save, remove, run };
}
