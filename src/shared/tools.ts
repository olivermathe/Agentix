export type HttpAuth = { kind: 'none' } | { kind: 'bearer' } | { kind: 'header'; name: string };

interface ToolInfo {
  id: string;
  name: string;
  description: string;
}

export interface HttpTool extends ToolInfo {
  kind: 'http';
  url: string;
  auth: HttpAuth;
  credentialConfigured?: boolean;
}

export interface AzureTool extends ToolInfo {
  kind: 'azure-card' | 'azure-recent';
}

export interface McpTool extends ToolInfo {
  kind: 'mcp';
  serverId: string;
  remoteName: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface McpOAuthOptions { clientId?: string }
export type McpLocalOptions = { kind: 'command'; command: string; args: string[] } |
  { kind: 'azure-devops'; organization: string };

export interface McpDraft {
  id: string;
  name: string;
  url?: string;
  local?: McpLocalOptions;
  clearCredential?: boolean;
  oauth?: McpOAuthOptions;
  signInAgain?: boolean;
}
export interface McpConnection extends Pick<McpDraft, 'id' | 'name' | 'url' | 'local' | 'oauth'> { credentialConfigured: boolean }

export const mcpOAuthRedirect = 'http://localhost:33437/callback';
export const azureMcpOrigin = 'https://mcp.dev.azure.com';

export const githubMcpUrl = 'https://api.githubcopilot.com/mcp/readonly';
export type Tool = HttpTool | AzureTool | McpTool;
export type ToolInputs = Record<string, unknown>;
export interface ToolResult { status: number; body: string }

export const azureCardTool = 'azure-card';
export const azureRecentTool = 'azure-recent';

export function toolParameters(tool: Tool): string[] {
  if (tool.kind === 'azure-card') return ['reference'];
  if (tool.kind === 'azure-recent') return [];
  if (tool.kind === 'http') return [...new Set([...tool.url.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)].map((match) => match[1]))];
  return [];
}
