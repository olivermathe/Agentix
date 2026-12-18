import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { McpLocalOptions } from '../shared/tools';

const azurePackage = '@azure-devops/mcp@2.11.1';
const azureLoginTool = 'core_list_projects';

export function validateLocal(draft: McpLocalOptions): McpLocalOptions {
  if (draft.kind === 'azure-devops') {
    const organization = draft.organization.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,49}$/.test(organization)) {
      throw new Error('Informe apenas o nome da organização do Azure DevOps.');
    }
    return { kind: 'azure-devops', organization };
  }
  if (draft.kind !== 'command' || !draft.command?.trim() || draft.command.length > 2000 ||
    /[\x00\r\n]/.test(draft.command) || !Array.isArray(draft.args) || draft.args.length > 100 ||
    draft.args.some((arg) => typeof arg !== 'string' || arg.length > 4000 || arg.includes('\0'))) {
    throw new Error('Informe um executável e uma lista válida de argumentos.');
  }
  return { kind: 'command', command: draft.command.trim(), args: draft.args };
}

function executablePath(): string {
  const home = homedir();
  const nvm = join(process.env.NVM_DIR || join(home, '.nvm'), 'versions', 'node');
  let versions: string[] = [];
  try {
    versions = readdirSync(nvm)
      .filter((entry) => /^v\d+\.\d+\.\d+$/.test(entry))
      .sort((left, right) => right.localeCompare(left, 'en', { numeric: true }))
      .map((entry) => join(nvm, entry, 'bin'));
  } catch { /* NVM is optional. */ }
  return [process.env.PATH, join(home, '.local', 'bin'), join(home, '.volta', 'bin'),
    '/opt/homebrew/bin', '/usr/local/bin', ...versions, '/usr/bin', '/bin'].filter(Boolean).join(delimiter);
}

export function openStdioSessions() {
  const sessions = new Map<string, Client>();

  async function stop(id: string) {
    const client = sessions.get(id);
    sessions.delete(id);
    await client?.close().catch(() => undefined);
  }

  async function use<T>(
    id: string, local: McpLocalOptions, outerSignal: AbortSignal, action: (client: Client, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const azure = local.kind === 'azure-devops';
    const timeout = AbortSignal.timeout(azure ? 240000 : 30000);
    const signal = AbortSignal.any([outerSignal, timeout]);
    signal.throwIfAborted();
    try {
      let client = sessions.get(id);
      if (!client) {
        const started = new Client({ name: 'agentix', version: '0.1.0' });
        sessions.set(id, started);
        started.onclose = () => {
          if (sessions.get(id) === started) sessions.delete(id);
        };
        const command = azure ? 'npx' : local.command;
        const args = azure ? ['--yes', azurePackage, local.organization, '--authentication', 'interactive'] : local.args;
        const transport = new StdioClientTransport({
          command, args, cwd: homedir(), env: { PATH: executablePath() }, stderr: 'ignore',
        });
        try {
          await started.connect(transport, { signal, timeout: 30000 });
        } catch (error) {
          await transport.close().catch(() => undefined);
          if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
            throw new Error(azure ? 'Não foi possível iniciar o npx. Instale Node.js 20 ou superior para usar o MCP local do Azure DevOps.' :
              'Executável MCP não encontrado. Use o caminho absoluto ou confira se ele está no PATH.');
          }
          throw error;
        }
        client = started;
      }
      return await action(client, signal);
    } catch (error) {
      await stop(id);
      outerSignal.throwIfAborted();
      if (timeout.aborted) throw new Error(azure ? 'O tempo para concluir o login ou a consulta ao Azure DevOps expirou.' :
        'O servidor MCP local excedeu o tempo limite.');
      throw error;
    }
  }

  async function verifyAzure(client: Client, signal: AbortSignal) {
    const reply = await client.callTool({ name: azureLoginTool, arguments: { top: 1 } }, undefined, { signal, timeout: 230000 });
    if (reply.isError) throw new Error('O Azure DevOps não confirmou o acesso. Conclua o login com uma conta que tenha acesso à organização.');
  }

  return { use, stop, verifyAzure, close: () => { for (const id of sessions.keys()) void stop(id); } };
}
