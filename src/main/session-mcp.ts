import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ToolInputs, ToolResult } from '../shared/tools';

export interface SessionTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  run(inputs: ToolInputs, signal: AbortSignal): ToolResult | Promise<ToolResult>;
}

export interface NativeMcpSession {
  url: string;
  authorization: string;
  toolNames: string[];
  close(): Promise<void>;
}

export async function openNativeMcpSession(entries: SessionTool[], signal: AbortSignal): Promise<NativeMcpSession> {
  signal.throwIfAborted();
  const tools = new Map<string, SessionTool>();
  for (const tool of entries) {
    const base = tool.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'tool';
    let name = base;
    for (let index = 1; tools.has(name); index++) {
      const suffix = createHash('sha256').update(JSON.stringify([tool.title, index])).digest('hex').slice(0, 8);
      name = base + '_' + suffix;
    }
    tools.set(name, tool);
  }

  const authorization = 'Bearer ' + randomBytes(32).toString('hex');
  const expected = Buffer.from(authorization);
  const http = createServer(async (req, res) => {
    const header = Buffer.from(req.headers.authorization ?? '');
    if (req.url !== '/mcp' || req.headers.origin || header.length !== expected.length || !timingSafeEqual(header, expected)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }

    const request = new AbortController();
    const server = new Server({ name: 'agentix', version: '0.1.0' }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => {
      request.abort();
      void server.close().catch(() => undefined);
    });

    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [...tools].map(([name, tool]) => ({
        name, title: tool.title, description: tool.description,
        inputSchema: tool.inputSchema as Tool['inputSchema'],
        annotations: { readOnlyHint: tool.readOnly },
      })),
    }));

    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const tool = tools.get(params.name);
      if (!tool) return { isError: true, content: [{ type: 'text', text: 'Ferramenta fora do escopo da sessão.' }] };
      try {
        const result = await tool.run(params.arguments ?? {}, AbortSignal.any([signal, request.signal]));
        return { isError: result.status < 200 || result.status >= 300, content: [{ type: 'text', text: result.body }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Falha na consulta.' }] };
      }
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
      else res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      http.removeListener('error', reject);
      resolve();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string') {
    http.close();
    throw new Error('Não foi possível iniciar o MCP local da sessão.');
  }
  const close = () => new Promise<void>(resolve => {
    http.close(() => resolve());
    http.closeAllConnections();
  });
  return { url: `http://127.0.0.1:${address.port}/mcp`, authorization, toolNames: [...tools.keys()], close };
}
