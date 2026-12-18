import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron';
import { constants, existsSync } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import agentixIcon from '../../assets/agentix.png?inline';
import { DatabaseSync } from 'node:sqlite';
import { addAzureRun, applyCommand, ensureAzureRunIsNew, initialState } from './state';
import { fetchAzureCard } from './azure';
import { authProvider, cancelAllLogins, cancelLogin, checkAuth, startLogin } from './auth';
import { generateKiroPlan } from './kiro';
import { generateClaudePlan } from './claude';
import { implementLocally } from './implementation';
import { inspectRepository } from './repository';
import { suggestTestCommands } from './test-suggestions';
import { openPromptHistory } from './prompt-history';
import { registerLibrary } from './library';
import { implementationIsActive, type Command, type Executor, type Implementation, type PromptScope, type State } from '../shared/contracts';

function plannerFor(executor: Executor) {
  switch (executor) {
    case 'Kiro': return generateKiroPlan;
    case 'Claude Code': return generateClaudePlan;
    default: throw new Error('Selecione Kiro ou Claude Code para gerar um plano real.');
  }
}

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;
declare const MAIN_WINDOW_VITE_NAME: string;

const testData = process.env.AGENTIX_TEST_DATA ?? process.env.AGETIX_TEST_DATA;
if (testData) app.setPath('userData', testData);

function databasePath(): string {
  const userData = app.getPath('userData');
  const current = join(userData, 'agentix.sqlite');
  if (existsSync(current)) return current;

  // The previous name used a different profile directory and database filename.
  const legacy = [join(userData, 'agetix.sqlite')];
  if (!testData) legacy.push(join(app.getPath('appData'), 'Agetix', 'agetix.sqlite'));
  return legacy.find(existsSync) ?? current;
}

function openWindow() {
  const window = new BrowserWindow({
    width: 1310, height: 820, minWidth: 940, minHeight: 610,
    titleBarStyle: 'hiddenInset', backgroundColor: '#fdfcfb',
    webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    const destination = new URL(url);
    if (['http:', 'https:'].includes(destination.protocol) && !destination.username && !destination.password) {
      void shell.openExternal(destination.href).catch(() => undefined);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void window.loadFile(join(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'index.html'));
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(() => {
  if (!app.isPackaged) app.dock?.setIcon(nativeImage.createFromDataURL(agentixIcon));
  const db = new DatabaseSync(databasePath());
  db.exec('CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)');
  const save = db.prepare('INSERT OR REPLACE INTO workspace VALUES (1, ?)');
  const read = db.prepare('SELECT data FROM workspace WHERE id = 1');
  const record = read.get();
  let state: State = record ? JSON.parse(String(record.data)) as State : initialState();
  if (!record) save.run(JSON.stringify(state));

  const jobs = new Map<string, { controller: AbortController; repositoryKey: string }>();
  let shuttingDown = false;

  function broadcast(channel: string, value?: State) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send(channel, value);
    }
  }

  const closeLibrary = registerLibrary(db, state.theme);
  const prompts = openPromptHistory(db, () => broadcast('agentix:prompts-changed'), () => shuttingDown);

  function commit(next: State) {
    save.run(JSON.stringify(next));
    state = next;
    broadcast('agentix:state', state);
    return state;
  }

  function updateImplementation(runId: string, attemptId: string, changes: Partial<Implementation>, event?: string) {
    return commit({ ...state, runs: state.runs.map((run) => {
      if (run.id !== runId) return run;
      return {
        ...run,
        implementations: run.implementations?.map((attempt) => attempt.id === attemptId ? { ...attempt, ...changes } : attempt),
        events: event ? [...run.events, { title: event, detail: changes.error ?? '', at: new Date().toISOString() }] : run.events,
      };
    }) });
  }

  for (const run of state.runs) {
    const latest = run.implementations?.at(-1);
    if (latest && implementationIsActive(latest.status)) updateImplementation(run.id, latest.id, {
      status: 'interrupted', finishedAt: new Date().toISOString(), error: 'O Agentix foi encerrado antes da conclusão.',
    }, 'Implementação interrompida');
  }

  function approvedExecution(id: string) {
    const run = state.runs.find((item) => item.id === id);
    const plan = run?.plans.at(-1);
    if (!run?.source || run.stage !== 'approved' || !plan || (run.executor !== 'Kiro' && run.executor !== 'Claude Code')) {
      throw new Error('Abra um card real com a versão atual do plano aprovada.');
    }
    return { run, source: run.source, plan, executor: run.executor };
  }

  function absoluteDirectory(value: string): string {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('Selecione uma pasta com caminho absoluto.');
    return value;
  }

  ipcMain.handle('agentix:choose-directory', async (_, purpose: unknown) => {
    const result = await dialog.showOpenDialog({
      title: purpose === 'checkouts' ? 'Selecionar pasta de checkouts' : 'Selecionar repositório Git',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.filePaths[0];
  });
  ipcMain.handle('agentix:list-prompts', (_, scope: PromptScope) => {
    if (!scope || typeof scope !== 'object' || !(
      'runId' in scope ? typeof scope.runId === 'string' : typeof scope.cardReference === 'string'
    )) throw new Error('Escopo de prompts inválido.');
    return prompts.list(scope);
  });
  ipcMain.handle('agentix:suggest-tests', async (_, id: string, path: string) => {
    const { plan, executor, source } = approvedExecution(id);
    return suggestTestCommands(await inspectRepository(absoluteDirectory(path)), executor, plan,
      prompts.observe({ runId: id, step: 'test-suggestions', executor, planVersion: plan.version }, source.url));
  });

  ipcMain.handle('agentix:auth-status', (_, provider: unknown) => checkAuth(authProvider(provider)));
  ipcMain.handle('agentix:auth-login', (_, provider: unknown) => startLogin(authProvider(provider)));
  ipcMain.handle('agentix:auth-cancel', (_, provider: unknown) => cancelLogin(authProvider(provider)));
  ipcMain.handle('agentix:read', () => state);
  ipcMain.handle('agentix:preview-card', (_, reference: string) => fetchAzureCard(reference));
  ipcMain.handle('agentix:dispatch', async (_, command: Command) => {
    if (command.type === 'checkoutRoot') {
      if (command.path === undefined) return commit({ ...state, checkoutRoot: undefined });
      const path = await realpath(absoluteDirectory(command.path));
      if (!(await stat(path)).isDirectory()) throw new Error('Selecione uma pasta para os checkouts.');
      await access(path, constants.W_OK);
      return commit({ ...state, checkoutRoot: path });
    }

    if (command.type === 'implement') {
      const { run, source, plan, executor } = approvedExecution(command.id);
      if (plan.version !== command.version) throw new Error('A versão deste plano mudou.');
      if (run.implementations?.at(-1)?.status === 'completed') throw new Error('Esta implementação já foi concluída.');
      if (!Array.isArray(command.commands) || !command.commands.length || command.commands.length > 8 ||
          command.commands.some((item) => typeof item !== 'string' || !item.trim() || item.length > 500)) {
        throw new Error('Informe de um a oito comandos locais, com até 500 caracteres por comando.');
      }

      const repository = await inspectRepository(absoluteDirectory(command.repository));
      if (shuttingDown) throw new Error('O Agentix está sendo encerrado.');
      if (jobs.has(run.id)) throw new Error('Já existe uma implementação ativa para este card.');
      if (state.runs.find(({ id }) => id === run.id)?.implementations?.at(-1)?.status === 'completed') {
        throw new Error('Esta implementação já foi concluída.');
      }
      const occupant = [...jobs].find(([, job]) => job.repositoryKey === repository.key);
      if (occupant) {
        const other = state.runs.find(({ id }) => id === occupant[0]);
        throw new Error(`Este repositório está em uso pelo card #${other?.card ?? 'em execução'}. Aguarde a conclusão para tentar novamente.`);
      }

      const root = state.checkoutRoot ?? join(app.getPath('userData'), 'implementations');
      const inside = relative(repository.directory, root);
      if (!inside || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))) {
        throw new Error('Em Configurações, selecione uma pasta de checkouts fora do repositório escolhido.');
      }
      const id = randomUUID();
      const attempt: Implementation = {
        id, repository: repository.directory, branch: `feature/agentix-${source.id}-${id.slice(0, 8)}`,
        planVersion: plan.version, commands: command.commands.map((item) => item.trim()), tests: [],
        status: 'preparing', startedAt: new Date().toISOString(),
      };
      const controller = new AbortController();
      commit({ ...state, runs: state.runs.map((item) => item.id === run.id ? {
        ...item,
        implementations: [...(item.implementations ?? []), attempt],
        events: [...item.events, { title: 'Implementação local solicitada', detail: `Plano v${plan.version} · ${item.executor}`, at: attempt.startedAt }],
      } : item) });
      jobs.set(run.id, { controller, repositoryKey: repository.key });
      void implementLocally(run, plan, attempt, repository, root, controller.signal,
        (changes, event) => { if (!shuttingDown) updateImplementation(run.id, id, changes, event); },
        prompts.observe({ runId: run.id, step: 'implementation', executor, planVersion: plan.version, branch: attempt.branch }, source.url))
        .catch((problem: unknown) => {
          if (!shuttingDown) updateImplementation(run.id, id, {
            status: 'failed', finishedAt: new Date().toISOString(),
            error: problem instanceof Error ? problem.message : 'Falha ao registrar a implementação.',
          });
        })
        .finally(() => jobs.delete(run.id));
      return state;
    }

    if (command.type === 'cancelImplementation') {
      const job = jobs.get(command.id);
      const attempt = state.runs.find(({ id }) => id === command.id)?.implementations?.at(-1);
      if (!job || !attempt || !implementationIsActive(attempt.status)) return state;
      job.controller.abort();
      return updateImplementation(command.id, attempt.id, {
        status: 'interrupted', finishedAt: new Date().toISOString(), error: 'Execução cancelada no Agentix.',
      }, 'Implementação cancelada');
    }

    if (command.type === 'startAzure') {
      const generatePlan = plannerFor(command.executor);
      const card = await fetchAzureCard(command.reference);
      if (card.revision !== command.revision) {
        throw new Error('O card mudou desde a prévia. Consulte novamente antes de gerar o plano.');
      }
      ensureAzureRunIsNew(state, card);
      const runId = randomUUID();
      const plan = await generatePlan(card, undefined, undefined,
        prompts.observe({ runId, step: 'plan', executor: command.executor, planVersion: 1 }, card.url));
      return commit(addAzureRun(state, card, command.executor, { ...plan, cardRevision: card.revision }, runId));
    }
    if (command.type === 'revise') {
      const run = state.runs.find(({ id }) => id === command.id);
      if (run?.source) {
        const prior = run.plans.at(-1);
        if (run.stage !== 'approval' || prior?.version !== command.version) {
          throw new Error('Abra a versão atual do plano antes de solicitar ajustes.');
        }
        const feedback = command.feedback.trim();
        if (!feedback || feedback.length > 4000) throw new Error('Informe até 4.000 caracteres de feedback.');
        const card = await fetchAzureCard(run.source.url);
        const planning = plannerFor(run.executor);
        if (run.executor !== 'Kiro' && run.executor !== 'Claude Code') throw new Error('Executor indisponível.');
        const plan = await planning(card, prior, feedback,
          prompts.observe({ runId: run.id, step: 'revision', executor: run.executor, planVersion: prior.version + 1 }, card.url));
        return commit(applyCommand(state, command, { card, plan: { ...plan, cardRevision: card.revision } }));
      }
    }

    return commit(applyCommand(state, command));
  });

  app.on('before-quit', () => {
    shuttingDown = true;
    for (const { controller } of jobs.values()) controller.abort();
    cancelAllLogins();
    closeLibrary();
    db.close();
  });
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) { openWindow(); return; }
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
  openWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
