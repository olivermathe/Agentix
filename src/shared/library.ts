import type { Executor, Theme } from './contracts';
import type { HttpTool, McpConnection, McpDraft, Tool, ToolInputs, ToolResult } from './tools';

export interface LibraryAgent {
  id: string;
  name: string;
  description: string;
  prompt: string;
  suggestions: string[];
  executor: Executor;
  mcpIds?: string[];
  agentIds?: string[];
  skillIds: string[];
  toolIds?: string[];
}

export interface LibrarySkill {
  id: string;
  name: string;
  slug: string;
  description: string;
  prompt: string;
}

export interface ChatWorkspace {
  folder: string;
  mode: 'read' | 'edit';
}

export type NativeToolPermissions = Partial<Record<Executor, boolean>>;

export interface ChatSettings {
  debugMode?: boolean;
  workspace?: ChatWorkspace;
  nativeTools?: NativeToolPermissions;
}

export function allowsNativeTools(executor: Executor, settings: NativeToolPermissions | undefined): boolean {
  return settings?.[executor] ?? executor === 'Codex';
}

export type WorkspaceChange =
  | { path: string; kind: 'created' | 'modified'; diff: string }
  | { path: string; kind: 'failed'; error: string };

export type WorkspaceAction = 'choose' | 'clear' | 'read' | 'edit';

export interface ChatArtifact {
  key: string;
  name: string;
  image: boolean;
  workspaceName?: string;
  workspaceError?: string;
}

export interface ChatActivity {
  chatId: string;
  label: string;
}

export interface ModelTokenUsage {
  input: number;
  output: number;
  cachedInput?: number;
  partial?: boolean;
}

export type ChatMessageRole = 'user' | 'assistant';

export interface Turn {
  id: string;
  question: string;
  answer: string;
  executor: Executor;
  sources: string[];
  at: string;
  changes?: WorkspaceChange[];
  artifacts?: ChatArtifact[];
  activity?: string[];
  usage?: ModelTokenUsage | null;
  replyDeleted?: boolean;
}

export interface ChatSummary {
  id: string;
  agentId: string;
  title: string;
  executor: Executor;
  updatedAt: string;
  pinned: boolean;
}

export interface LibraryChat extends ChatSummary, ChatSettings {
  turns: Turn[];
}

export interface LibraryData {
  tools: Tool[];
  mcpConnections: McpConnection[];
  agents: LibraryAgent[];
  skills: LibrarySkill[];
  chats: ChatSummary[];
  theme: Theme;
}

export type LibraryCommand =
  | { type: 'save-agent'; agent: LibraryAgent }
  | { type: 'remove-agent'; id: string }
  | { type: 'rename-chat'; id: string; title: string }
  | { type: 'pin-chat'; id: string; pinned: boolean }
  | { type: 'save-skill'; skill: LibrarySkill }
  | { type: 'remove-skill'; id: string }
  | { type: 'save-tool'; tool: HttpTool; credential?: string }
  | { type: 'remove-tool'; id: string }
  | { type: 'save-mcp'; connection: McpDraft; token?: string }
  | { type: 'cancel-mcp'; id: string }
  | { type: 'remove-mcp'; id: string }
  | { type: 'theme'; theme: Theme };

export interface LibraryApi {
  read(): Promise<LibraryData>;
  testTool(tool: Tool, inputs: ToolInputs, credential?: string): Promise<ToolResult>;
  update(command: LibraryCommand): Promise<LibraryData>;
  readChat(chatId: string): Promise<LibraryChat>;
  removeMessage(chatId: string, turnId: string, role: ChatMessageRole): Promise<LibraryChat>;
  configureNativeTools(chatId: string, agentId: string, executor: Executor, allowed: boolean): Promise<NativeToolPermissions>;
  configureDebugMode(chatId: string, agentId: string, enabled: boolean): Promise<boolean>;
  openDebugLogs(chatId: string): Promise<void>;
  configureWorkspace(chatId: string, agentId: string, action: WorkspaceAction): Promise<ChatWorkspace | undefined>;
  send(chatId: string, agentId: string, text: string, executor: Executor): Promise<{ chat: ChatSummary; turn: Turn }>;
  subscribeActivity(listener: (event: ChatActivity) => void): () => void;
  cancel(chatId: string): Promise<void>;
  previewArtifact(chatId: string, turnId: string, key: string): Promise<string | undefined>;
  revealArtifact(chatId: string, turnId: string, key: string): Promise<void>;
}
