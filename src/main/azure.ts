import { runCli } from './cli';
import { azureResource } from './auth';
import type { AzureCard } from '../shared/contracts';

const defaultOrganization = 'StixFidelidade';
const defaultProject = 'Projetos';
const entityNames: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function plainText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:br|p|div|li|h[1-6]|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, key: string) => {
      if (!key.startsWith('#')) return entityNames[key.toLowerCase()] ?? match;
      const hex = key[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/[ \t]+/g, ' ').replace(/\n[ \t\n]+/g, '\n').trim().slice(0, limit);
}

export function parseCardReference(reference: string) {
  const input = reference.trim();
  const number = /^#?([1-9]\d{0,9})$/.exec(input);
  if (number) return { organization: defaultOrganization, project: defaultProject, id: Number(number[1]) };

  const match = /^https:\/\/dev\.azure\.com\/([a-z\d][a-z\d-]*)\/([^/?#]+)\/_workitems\/edit\/([1-9]\d{0,9})\/?(?:[?#].*)?$/i.exec(input);
  if (!match) throw new Error('Informe um ID ou um link de card no formato https://dev.azure.com/organização/projeto/_workitems/edit/123.');
  let project: string;
  try { project = decodeURIComponent(match[2]); } catch { throw new Error('O projeto no link do card é inválido.'); }
  if (project === '.' || project === '..' || /[\/\\\x00-\x1f]/.test(project)) throw new Error('O projeto no link do card é inválido.');
  return { organization: match[1], project, id: Number(match[3]) };
}

export async function azureToken(signal?: AbortSignal) {
  const token = await runCli('az', ['account', 'get-access-token', '--resource', azureResource,
    '--query', 'accessToken', '--output', 'tsv', '--only-show-errors'], { timeout: 25000, signal });
  if (!token) throw new Error('O Azure CLI não retornou uma credencial. Execute az login no terminal.');
  return token;
}

export async function fetchAzureCard(reference: string, signal?: AbortSignal): Promise<AzureCard> {
  const { organization, project, id } = parseCardReference(reference);
  const token = await azureToken(signal);

  const base = `https://dev.azure.com/${organization}/${encodeURIComponent(project)}`;
  const url = new URL(`${base}/_apis/wit/workitems/${id}`);
  url.searchParams.set('api-version', '7.1');
  url.searchParams.set('fields', [
    'System.Title', 'System.TeamProject', 'System.WorkItemType', 'System.State', 'System.Description',
    'Microsoft.VSTS.Common.AcceptanceCriteria', 'Microsoft.VSTS.TCM.ReproSteps',
  ].join(','));

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error('Não foi possível conectar ao Azure DevOps. Confira a rede e o endereço do card.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('O Azure recusou a leitura. Confira a conta e as permissões do projeto.');
  if (response.status === 404) throw new Error(`Card #${id} não encontrado em ${organization}/${project}, ou sem acesso.`);
  if (!response.ok) throw new Error(`O Azure DevOps respondeu com HTTP ${response.status}.`);

  const payload = await response.json() as { id: number; rev: number; fields?: Record<string, unknown> };
  const fields = payload.fields ?? {};
  const title = plainText(fields['System.Title'], 300);
  if (payload.id !== id || !Number.isSafeInteger(payload.rev) || !title) throw new Error('O Azure retornou um card inválido.');
  return {
    id, revision: payload.rev, organization, project: plainText(fields['System.TeamProject'], 150) || project,
    url: `${base}/_workitems/edit/${id}`, title,
    type: plainText(fields['System.WorkItemType'], 80), status: plainText(fields['System.State'], 80),
    description: plainText(fields['System.Description'], 12000),
    acceptance: plainText(fields['Microsoft.VSTS.Common.AcceptanceCriteria'], 8000),
    reproSteps: plainText(fields['Microsoft.VSTS.TCM.ReproSteps'], 8000),
  };
}

export async function listAzureCards(signal: AbortSignal) {
  const token = await azureToken(signal);
  const base = `https://dev.azure.com/${defaultOrganization}/${encodeURIComponent(defaultProject)}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  const options = { headers, redirect: 'error' as const, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) };
  const query = await fetch(base + '/_apis/wit/wiql?api-version=7.1&$top=5', {
    ...options, method: 'POST',
    body: JSON.stringify({ query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC' }),
  });
  if (!query.ok) throw new Error(`A consulta do Azure DevOps retornou HTTP ${query.status}.`);
  const result = await query.json() as { workItems?: { id: number }[] };
  const ids = (result.workItems ?? []).slice(0, 5).map(({ id }) => id);
  if (!ids.length) return [];
  const url = new URL(base + '/_apis/wit/workitems');
  url.search = new URLSearchParams({ ids: ids.join(','), fields: 'System.Title,System.State,System.WorkItemType', 'api-version': '7.1' }).toString();
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`A leitura dos cards do Azure DevOps retornou HTTP ${response.status}.`);
  const cards = await response.json() as { value: { id: number; fields: Record<string, unknown> }[] };
  return cards.value.map(({ id, fields }) => ({
    id, url: base + '/_workitems/edit/' + id, title: plainText(fields['System.Title'], 300),
    status: plainText(fields['System.State'], 80), type: plainText(fields['System.WorkItemType'], 80),
  }));
}
