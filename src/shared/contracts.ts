export const executors = ['Kiro', 'Codex', 'Claude Code', 'Copilot'] as const;
export type Executor = typeof executors[number];
export const plannerExecutors = ['Kiro', 'Claude Code'] as const;
export type PlannerExecutor = typeof plannerExecutors[number];
export const plannerAuth = { Kiro: 'kiro', 'Claude Code': 'claude' } as const;
export type Theme = 'light' | 'dark';
export type Stage = 'approval' | 'approved' | 'qa' | 'staff';

export interface Event {
  title: string;
  detail: string;
  at: string;
}

export interface AzureCard {
  id: number;
  revision: number;
  organization: string;
  project: string;
  url: string;
  title: string;
  type: string;
  status: string;
  description: string;
  acceptance: string;
  reproSteps: string;
}

export interface Plan {
  version: number;
  items: string[];
  risks?: string[];
  localTests?: string[];
  qaTests?: string[];
  questions?: string[];
  cardRevision?: number;
}

export type ImplementationStatus = 'preparing' | 'coding' | 'testing' | 'completed' | 'failed' | 'interrupted';

export function implementationIsActive(status?: ImplementationStatus): boolean {
  return status === 'preparing' || status === 'coding' || status === 'testing';
}

export interface Implementation {
  id: string;
  status: ImplementationStatus;
  repository: string;
  branch: string;
  planVersion: number;
  commands: string[];
  tests: { command: string; output: string; exitCode: number | null; truncated: boolean; error?: string }[];
  startedAt: string;
  finishedAt?: string;
  checkout?: string;
  baseCommit?: string;
  baseSource?: string;
  diff?: string;
  diffTruncated?: boolean;
  error?: string;
}

export interface Run {
  id: string;
  card: string;
  title: string;
  executor: Executor;
  stage: Stage;
  source?: AzureCard;
  implementations?: Implementation[];
  plans: Plan[];
  events: Event[];
}

export interface TestSuggestion {
  commands: string[];
  notes: string;
  ref: string;
  commit: string;
}

export interface State {
  checkoutRoot?: string;
  theme: Theme;
  runs: Run[];
}

export type Command =
  | { type: 'theme'; theme: Theme }
  | { type: 'checkoutRoot'; path?: string }
  | { type: 'start'; card: string; title: string; executor: Executor }
  | { type: 'startAzure'; reference: string; revision: number; executor: PlannerExecutor }
  | { type: 'revise'; id: string; version: number; feedback: string }
  | { type: 'approve'; id: string; version: number }
  | { type: 'implement'; id: string; version: number; repository: string; commands: string[] }
  | { type: 'cancelImplementation'; id: string };

export type AuthProvider = 'azure' | 'codex' | 'copilot' | typeof plannerAuth[PlannerExecutor];
export interface AuthStatus {
  state: 'connected' | 'sign-in-required' | 'unavailable' | 'check-failed';
  message?: string;
}

export type PromptScope = { runId: string } | { cardReference: string };

export interface PromptEntry {
  id: string;
  runId: string;
  executor: PlannerExecutor;
  step: 'plan' | 'revision' | 'test-suggestions' | 'implementation';
  planVersion: number;
  branch?: string;
  startedAt: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted';
  text: string;
  profile?: string;
  outputSchema?: string;
  configuredModel?: string;
}

export interface DesktopApi {
  listPrompts(scope: PromptScope): Promise<PromptEntry[]>;
  subscribePrompts(listener: () => void): () => void;
  checkAuth(provider: AuthProvider): Promise<AuthStatus>;
  startLogin(provider: AuthProvider): Promise<AuthStatus>;
  cancelLogin(provider: AuthProvider): Promise<void>;
  read(): Promise<State>;
  subscribe(listener: (state: State) => void): () => void;
  chooseDirectory(purpose: 'repository' | 'checkouts'): Promise<string | undefined>;
  suggestTests(runId: string, repository: string): Promise<TestSuggestion>;
  previewCard(reference: string): Promise<AzureCard>;
  dispatch(command: Command): Promise<State>;
}
