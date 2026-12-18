import { useState } from 'react';
import { Play } from 'lucide-react';
import { toolParameters, type HttpAuth, type Tool, type ToolInputs, type ToolResult } from '../shared/tools';
import type { LibraryCommand } from '../shared/library';

export function ToolEditor({ initial, save, close, remove }: {
  initial: Tool;
  save(command: LibraryCommand): Promise<boolean>;
  close(): void;
  remove?: () => void;
}) {
  const [tool, setTool] = useState(initial);
  const [credential, setCredential] = useState('');
  const [parameters, setParameters] = useState<Record<string, string>>({});
  const [json, setJson] = useState('{}');
  const [result, setResult] = useState<ToolResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = tool.kind === 'http';
  const names = toolParameters(tool);

  function setAuth(kind: HttpAuth['kind']) {
    if (tool.kind !== 'http') return;
    setCredential('');
    setTool({ ...tool, auth: kind === 'header' ? { kind, name: 'X-API-Key' } : { kind } });
  }

  async function test() {
    setError('');
    setResult(undefined);
    setBusy(true);
    try {
      let inputs: ToolInputs = Object.fromEntries(names.map((name) => [name, parameters[name] ?? '']));
      if (tool.kind === 'mcp') {
        const decoded: unknown = JSON.parse(json);
        if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error('Informe os argumentos como um objeto JSON.');
        inputs = decoded as ToolInputs;
      }
      setResult(await window.agentixLibrary.testTool(tool, inputs, credential || undefined));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
        : 'Não foi possível testar a ferramenta.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="agent-editor" onSubmit={async (event) => {
    event.preventDefault();
    if (tool.kind !== 'http' || busy) return;
    setBusy(true);
    try {
      if (await save({ type: 'save-tool', tool, credential: credential || undefined })) close();
    } finally { setBusy(false); }
  }}>
    <div className="library-heading"><h1>{initial.name ? (editable ? 'Editar ferramenta' : initial.name) : 'Nova ferramenta GET'}</h1></div>
    {tool.kind === 'http' ? <>
      <label>Nome<input value={tool.name} onChange={(event) => setTool({ ...tool, name: event.target.value })} required maxLength={100}/></label>
      <label>Quando usar<textarea value={tool.description} onChange={(event) => setTool({ ...tool, description: event.target.value })}
        required maxLength={1500} rows={2} placeholder="Descreva o que a ferramenta consulta e quando o agente deve usá-la."/></label>
      <label>URL GET<input value={tool.url} onChange={(event) => setTool({ ...tool, url: event.target.value })}
        required maxLength={2000} placeholder="https://api.github.com/repos/{owner}/{repo}"/></label>
      <small>Use chaves para definir parâmetros no caminho ou na query, como {'{owner}'}.</small>
      <label>Autenticação<select aria-label="Autenticação" value={tool.auth.kind} onChange={(event) => setAuth(event.target.value as HttpAuth['kind'])}>
        <option value="none">Sem autenticação</option><option value="bearer">Token Bearer</option><option value="header">Chave de API no cabeçalho</option>
      </select></label>
      {tool.auth.kind === 'header' && <label>Cabeçalho<input value={tool.auth.name}
        onChange={(event) => setTool({ ...tool, auth: { kind: 'header', name: event.target.value } })} required maxLength={64}/></label>}
      {tool.auth.kind !== 'none' && <label>Credencial<input type="password" autoComplete="off" value={credential}
        onChange={(event) => setCredential(event.target.value)} maxLength={4096}
        placeholder={tool.credentialConfigured ? 'Credencial salva · preencha para substituir' : 'Cole o token ou a chave da API'}/></label>}
    </> : tool.kind === 'mcp' ? <><p>{tool.description}</p><code>{tool.remoteName}</code>
      <details><summary>Esquema de entrada</summary><pre className="evidence-output">{JSON.stringify(tool.inputSchema, null, 2)}</pre></details></>
      : <p>{tool.description} A autenticação usa a sessão do Azure CLI.</p>}

    <section className="editor-section tool-test">
      <h2>Teste da ferramenta</h2>
      {tool.kind === 'mcp' && <label>Argumentos JSON<textarea aria-label="Argumentos JSON" value={json} rows={5} maxLength={15000}
        disabled={busy} onChange={(event) => setJson(event.target.value)}/></label>}
      {names.map((name) => <label key={name}>{name}<input value={parameters[name] ?? ''} maxLength={500}
        onChange={(event) => setParameters((prior) => ({ ...prior, [name]: event.target.value }))} /></label>)}
      <button type="button" className="secondary" disabled={busy || (tool.kind === 'http' && (!tool.name.trim() || !tool.description.trim() || !tool.url.trim())) ||
        names.some((name) => !parameters[name]?.trim())} onClick={() => void test()}><Play size={15}/> {busy ? 'Aguarde…' : 'Testar'}</button>
      {error && <p className="error" role="alert">{error}</p>}
      {result && <div role="status"><strong>{tool.kind === 'mcp' ? (result.status === 200 ? 'MCP concluído' : 'Erro da ferramenta MCP') : 'HTTP ' + result.status}</strong><pre className="evidence-output">{result.body || 'Resposta sem conteúdo.'}</pre></div>}
    </section>

    <div className="editor-actions">
      {remove && <button type="button" className="secondary danger-text" disabled={busy} onClick={remove}>Excluir ferramenta</button>}
      <div className="actions"><button type="button" className="secondary" onClick={close}>{editable ? 'Cancelar' : 'Voltar'}</button>
        {editable && <button className="primary" disabled={busy}>Salvar ferramenta</button>}</div>
    </div>
  </form>;
}
