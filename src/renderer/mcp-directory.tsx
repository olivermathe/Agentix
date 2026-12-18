import { useState } from 'react';
import { ArrowLeft, BookOpen, ExternalLink, Plug, Plus } from 'lucide-react';
import { azureMcpOrigin, githubMcpUrl, type McpConnection } from '../shared/tools';
import type { LibraryCommand } from '../shared/library';

export interface McpPreset {
  id: string;
  name: string;
  url: string;
  description: string;
  docs: string;
  auth: 'none' | 'token' | 'oauth' | 'local';
}

const azureLocalPreset: McpPreset = {
  id: 'preset-azure-devops-local', name: 'Azure DevOps local', url: '', auth: 'local',
  description: 'Use o servidor oficial no seu computador e entre com sua conta Microsoft.',
  docs: 'https://github.com/microsoft/azure-devops-mcp/blob/main/docs/GETTINGSTARTED.md#authentication',
};

const presets: McpPreset[] = [
  azureLocalPreset,
  {
    id: 'preset-azure-devops', name: 'Azure DevOps oficial', url: azureMcpOrigin, auth: 'oauth',
    description: 'Conecte sua organização com login Microsoft Entra e escolha as ferramentas para suas skills.',
    docs: 'https://learn.microsoft.com/pt-br/azure/devops/mcp-server/remote-mcp-server?view=azure-devops',
  },
  {
    id: 'preset-github', name: 'GitHub oficial', url: githubMcpUrl, auth: 'token',
    description: 'Consulte repositórios, issues e pull requests em modo de leitura.',
    docs: 'https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md',
  },
  {
    id: 'preset-microsoft-learn', name: 'Microsoft Learn', url: 'https://learn.microsoft.com/api/mcp', auth: 'none',
    description: 'Pesquise documentação técnica e exemplos da Microsoft.',
    docs: 'https://learn.microsoft.com/en-us/training/support/mcp-developer-reference',
  },
  {
    id: 'preset-openai-docs', name: 'OpenAI Docs', url: 'https://developers.openai.com/mcp', auth: 'none',
    description: 'Consulte a documentação da API, do Codex e do ChatGPT.',
    docs: 'https://developers.openai.com/learn/docs-mcp',
  },
  {
    id: 'preset-aws-knowledge', name: 'AWS Knowledge', url: 'https://knowledge-mcp.global.api.aws', auth: 'none',
    description: 'Pesquise documentação, referências de API e guias da AWS.',
    docs: 'https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server/',
  },
  {
    id: 'preset-cloudflare-docs', name: 'Cloudflare Docs', url: 'https://docs.mcp.cloudflare.com/mcp', auth: 'none',
    description: 'Pesquise guias e referências para produtos da Cloudflare.',
    docs: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
  },
];

function comparableUrl(address: string) {
  return address.replace(/\/$/, '');
}

export function McpDirectory({ connections, save, back, manual, configure, configurePreset }: {
  connections: McpConnection[];
  save(command: LibraryCommand): Promise<boolean>;
  back(): void;
  manual(local?: boolean): void;
  configure(connection: McpConnection): void;
  configurePreset(preset: McpPreset): void;
}) {
  const [connecting, setConnecting] = useState('');

  async function connect(preset: McpPreset) {
    if (preset.auth !== 'none') { configurePreset(preset); return; }
    setConnecting(preset.id);
    try {
      await save({ type: 'save-mcp', connection: { id: preset.id, name: preset.name, url: preset.url } });
    } finally {
      setConnecting('');
    }
  }

  return <>
    <div className="library-heading">
      <div>
        <button className="archive-link mcp-back" onClick={back} disabled={!!connecting}><ArrowLeft size={16}/> Ferramentas</button>
        <h1>Catálogo MCP</h1>
        <p>Conecte servidores MCP para disponibilizá-los no editor de agentes.</p>
      </div>
      <div className="actions">
        <button className="secondary" onClick={() => manual(true)} disabled={!!connecting}><Plus size={16}/> Adicionar comando local</button>
        <button className="secondary" onClick={() => manual()} disabled={!!connecting}><Plus size={16}/> Adicionar por URL</button>
      </div>
    </div>
    <div className="library-grid">
      {presets.map((preset) => {
        const existing = connections.find((item) => item.id === preset.id || !!item.url && comparableUrl(item.url) === comparableUrl(preset.url));
        return <article className="library-card" key={preset.id}>
          <span className="library-symbol"><BookOpen size={22}/></span>
          <h2>{preset.name}</h2><p>{preset.description}</p>
          <div className="library-tags"><span>{existing ? 'Conectado' : preset.auth === 'token' ? 'Token do GitHub' : preset.auth === 'oauth' ? 'OAuth Microsoft Entra' : preset.auth === 'local' ? 'Local · Login Microsoft' : 'Sem login'}</span></div>
          <div className="card-actions">
            <a className="mcp-docs-link" href={preset.docs} target="_blank" rel="noopener noreferrer">Documentação <ExternalLink size={13}/></a>
            {existing
              ? <button className="secondary" disabled={!!connecting} onClick={() => configure(existing)}>Configurar</button>
              : <button className="primary" disabled={!!connecting} onClick={() => void connect(preset)}><Plug size={15}/>
                {connecting === preset.id ? 'Conectando…' : 'Conectar'}
              </button>}
          </div>
        </article>;
      })}
    </div>
    <section className="mcp-more">
      <h2>Mais servidores MCP</h2>
      <p>Explore outros servidores nos registros públicos e use <strong>Adicionar por URL</strong> para os que oferecem Streamable HTTP.</p>
      <div className="actions">
        <a className="secondary mcp-docs-link" href="https://registry.modelcontextprotocol.io/" target="_blank" rel="noopener noreferrer">MCP Registry oficial <ExternalLink size={14}/></a>
        <a className="secondary mcp-docs-link" href="https://github.com/mcp" target="_blank" rel="noopener noreferrer">GitHub MCP Registry <ExternalLink size={14}/></a>
      </div>
    </section>
  </>;
}
