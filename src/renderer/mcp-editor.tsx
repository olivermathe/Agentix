import { useState } from 'react';
import { Plug } from 'lucide-react';
import { azureMcpOrigin, githubMcpUrl, mcpOAuthRedirect, type McpConnection } from '../shared/tools';
import type { LibraryCommand } from '../shared/library';
import type { McpPreset } from './mcp-directory';

type McpAuth = 'none' | 'bearer' | 'oauth';

export function McpEditor({ initial, preset, manualLocal, save, close, remove }: {
  initial?: McpConnection;
  preset?: McpPreset;
  manualLocal?: boolean;
  save(command: LibraryCommand): Promise<boolean>;
  close(): void;
  remove?: () => void;
}) {
  const [id] = useState(() => initial?.id ?? preset?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.name ?? preset?.name ?? '');
  const [url, setUrl] = useState(initial?.url ?? preset?.url ?? '');
  const [organization, setOrganization] = useState(initial?.local?.kind === 'azure-devops' ? initial.local.organization : '');
  const [command, setCommand] = useState(initial?.local?.kind === 'command' ? initial.local.command : '');
  const [args, setArgs] = useState(initial?.local?.kind === 'command' ? initial.local.args.join('\n') : '');
  const azureLocal = preset?.auth === 'local' || initial?.local?.kind === 'azure-devops';
  const local = azureLocal || manualLocal || !!initial?.local;
  const [auth, setAuth] = useState<McpAuth>(() => {
    if (initial?.oauth || preset?.auth === 'oauth') return 'oauth';
    return initial?.credentialConfigured || preset?.auth === 'token' ? 'bearer' : 'none';
  });
  const [clientId, setClientId] = useState(initial?.oauth?.clientId ?? '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const azurePreset = preset?.id === 'preset-azure-devops';
  const address = azurePreset ? azureMcpOrigin + '/' + encodeURIComponent(organization.trim()) : url.trim();
  const azure = address.startsWith(azureMcpOrigin + '/');
  const knownBearer = !!initial?.credentialConfigured && !initial.oauth;
  const canSubmit = !!name.trim() && (local
    ? azureLocal ? /^[a-zA-Z0-9][a-zA-Z0-9-]{0,49}$/.test(organization.trim()) : !!command.trim()
    : (azurePreset ? !!organization.trim() : !!address) &&
      (auth !== 'oauth' || !azure || !!clientId.trim()) && (auth !== 'bearer' || !!token.trim() || knownBearer));

  async function submit(signInAgain = false) {
    if (busy || !canSubmit) return;
    setBusy(true);
    try {
      if (await save({
        type: 'save-mcp',
        connection: local ? {
          id, name,
          local: azureLocal ? { kind: 'azure-devops', organization } :
            initial?.local ?? { kind: 'command', command, args: args.split(/\r?\n/).filter((arg) => arg.trim()) },
        } : {
          id, name, url: address, clearCredential: auth === 'none',
          oauth: auth === 'oauth' ? { clientId } : undefined,
          signInAgain,
        },
        token: !local && auth === 'bearer' ? token || undefined : undefined,
      })) close();
    } finally { setBusy(false); }
  }

  return <form className="agent-editor" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <div className="library-heading"><h1>{initial ? 'Configurar MCP' : 'Conectar MCP'}</h1></div>
    <p>O Agentix consulta o catálogo do servidor e disponibiliza as operações para os agentes vinculados.</p>
    <label>Nome da conexão<input autoFocus required value={name} maxLength={100} disabled={busy} onChange={(event) => setName(event.target.value)}/></label>
    {(azurePreset || azureLocal) && <label>Organização do Azure DevOps<input required value={organization} maxLength={50} disabled={busy}
      readOnly={!!initial} placeholder="Ex. StixFidelidade" onChange={(event) => setOrganization(event.target.value)}/></label>}
    {azureLocal && <p>O Agentix inicia o pacote oficial da Microsoft com Node.js 20 ou superior. Se o navegador abrir, entre com uma conta que tenha acesso à organização.</p>}
    {local && !azureLocal && <>
      <label>Executável<input required value={command} maxLength={2000} disabled={busy} readOnly={!!initial}
        placeholder="Ex. npx ou /caminho/para/servidor" onChange={(event) => setCommand(event.target.value)}/></label>
      <label>Argumentos (um por linha)<textarea value={args} disabled={busy} readOnly={!!initial}
        onChange={(event) => setArgs(event.target.value)}/></label>
      <p>O Agentix executa esse programa no seu computador. Use comandos de servidores em que você confia.</p>
    </>}
    {!local && !azurePreset && <label>URL MCP<input required value={url} maxLength={2000} readOnly={!!initial || !!preset}
      disabled={busy} onChange={(event) => setUrl(event.target.value)}/></label>}
    {url === githubMcpUrl && <p>GitHub oficial em modo de leitura. Use um token do GitHub com acesso aos repositórios que você quer consultar.</p>}
    {!local && <label>Autenticação<select value={auth} disabled={busy || azurePreset} onChange={(event) => setAuth(event.target.value as McpAuth)}>
      <option value="none">Sem login</option><option value="bearer">Token Bearer</option><option value="oauth">OAuth no navegador</option>
    </select></label>}
    {!local && auth === 'bearer' && <label>Token Bearer<input type="password" autoComplete="off" maxLength={4096} value={token} disabled={busy} required={!knownBearer}
      placeholder={knownBearer ? 'Token salvo · preencha para substituir' : 'Cole o token fornecido pelo serviço'}
      onChange={(event) => setToken(event.target.value)}/></label>}
    {!local && auth === 'oauth' && <>
      <label>Client ID OAuth<input value={clientId} autoComplete="off" maxLength={2048} disabled={busy} required={azure}
        placeholder={azure ? 'Application (client) ID do Microsoft Entra' : 'Opcional se o servidor aceitar registro dinâmico'}
        onChange={(event) => setClientId(event.target.value)}/></label>
      <p>{azure ? 'Registre um cliente público no Microsoft Entra e cadastre este endereço em Mobile and desktop applications.' :
        'Se o serviço exige um cliente pré-registrado, cadastre este endereço como retorno OAuth.'}</p>
      <p><code>{mcpOAuthRedirect}</code></p>
    </>}
    {busy && <p role="status">{azureLocal
      ? 'Iniciando o Azure DevOps. Conclua o login no navegador quando solicitado e volte ao Agentix.'
      : auth === 'oauth' ? 'Conectando. Se o navegador abrir, conclua o login e volte ao Agentix.' : 'Descobrindo ferramentas…'}</p>}
    <div className="editor-actions">
      {remove && <button type="button" className="secondary danger-text" onClick={remove} disabled={busy}>Desconectar MCP</button>}
      <div className="actions">
        <button type="button" className="secondary" onClick={() => { if (busy) void save({ type: 'cancel-mcp', id }); else close(); }}>Cancelar</button>
        {initial?.oauth && auth === 'oauth' && <button type="button" className="secondary" disabled={busy || !canSubmit}
          onClick={() => void submit(true)}>Entrar novamente</button>}
        <button className="primary" disabled={busy || !canSubmit}><Plug size={16}/>
          {busy ? 'Conectando…' : initial ? 'Atualizar ferramentas' : (azureLocal || auth === 'oauth') ? 'Entrar e conectar' : 'Conectar e descobrir'}
        </button>
      </div>
    </div>
  </form>;
}
