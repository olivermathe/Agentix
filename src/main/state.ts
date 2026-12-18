import { randomUUID } from 'node:crypto';
import { executors, type AzureCard, type Command, type Plan, type PlannerExecutor, type Run, type State } from '../shared/contracts';

export function initialState(): State {
  const samples: Pick<Run, 'card' | 'title' | 'executor' | 'stage'>[] = [
    { card: '4821', title: 'Ajustar retry', executor: 'Kiro', stage: 'approval' },
    { card: '4837', title: 'Corrigir timeout', executor: 'Codex', stage: 'qa' },
    { card: '4782', title: 'Atualizar logs', executor: 'Kiro', stage: 'staff' },
  ];
  return {
    theme: 'light',
    runs: samples.map((sample) => ({
      ...sample,
      id: randomUUID(),
      plans: [{ version: 1, items: ['Revisar o comportamento atual', 'Implementar o ajuste e cobrir falhas transitórias', 'Validar o cenário em QA'] }],
      events: [{ title: 'Execução de exemplo', detail: 'Card simulado para demonstrar a interface.', at: new Date().toISOString() }],
    })),
  };
}

export function applyCommand(state: State, command: Exclude<Command, { type: 'startAzure' | 'implement' | 'cancelImplementation' | 'checkoutRoot' }>, generated?: { card: AzureCard; plan: Plan }): State {
  if (command.type === 'theme') {
    if (command.theme !== 'light' && command.theme !== 'dark') throw new Error('Tema inválido.');
    return { ...state, theme: command.theme };
  }

  const at = new Date().toISOString();
  if (command.type === 'start') {
    const card = command.card.trim().match(/^(?:#?(\d+)|https:\/\/[^\s]+\/_workitems\/edit\/(\d+)\/?(?:\?[^\s]*)?)$/i);
    const cardId = card?.[1] ?? card?.[2];
    const title = command.title.trim();
    if (!cardId || !title || !executors.includes(command.executor)) throw new Error('Informe um card, um título e um executor válidos.');
    if (state.runs.some((run) => !run.source && run.card === cardId && run.stage !== 'staff')) throw new Error('Este card já tem uma execução ativa.');
    return {
      ...state,
      runs: [{
        id: randomUUID(), card: cardId, title, executor: command.executor, stage: 'approval',
        plans: [{ version: 1, items: ['Ler o card e conferir os critérios de aceite', 'Implementar a alteração na feature', 'Executar testes locais e validar em QA'] }],
        events: [{ title: 'Plano v1 pronto', detail: 'Plano de exemplo aguardando sua revisão.', at }],
      }, ...state.runs],
    };
  }

  const run = state.runs.find(({ id }) => id === command.id);
  const plan = run?.plans.at(-1);
  if (!run || run.stage !== 'approval' || plan?.version !== command.version) {
    throw new Error('Esta versão do plano já foi alterada ou aprovada.');
  }

  let updated: Run;
  if (command.type === 'revise') {
    if (run.source && !generated) throw new Error('Gere uma nova versão pelo executor antes de salvar.');
    const feedback = command.feedback.trim();
    if (!feedback) throw new Error('Descreva os ajustes solicitados.');
    updated = {
      ...run,
      ...(generated ? { source: generated.card, title: generated.card.title } : {}),
      plans: [...run.plans, generated?.plan ?? { version: plan.version + 1, items: [...plan.items, feedback] }],
      events: [...run.events, { title: 'Ajustes solicitados', detail: feedback, at }, {
        title: 'Nova versão pronta', detail: generated ? `${run.executor} retornou um plano revisado.` : 'O simulador incorporou o pedido ao plano.', at,
      }],
    };
  } else if (command.type === 'approve') {
    updated = {
      ...run,
      stage: 'approved',
      events: [...run.events, { title: `Plano v${plan.version} aprovado`, detail: plan.cardRevision ? `Aprovação local da revisão ${plan.cardRevision} do card.` : 'Aprovação registrada localmente.', at }],
    };
  } else {
    throw new Error('Comando inválido.');
  }

  return { ...state, runs: state.runs.map((item) => item.id === updated.id ? updated : item) };
}

export function ensureAzureRunIsNew(state: State, card: AzureCard) {
  if (state.runs.some((run) => run.source?.id === card.id &&
      run.source.organization.toLowerCase() === card.organization.toLowerCase() && run.stage === 'approval')) {
    throw new Error('Já há um plano deste card aguardando aprovação. Abra a execução existente para revisá-lo.');
  }
}

export function addAzureRun(state: State, source: AzureCard, executor: PlannerExecutor, plan: Plan, runId: string): State {
  ensureAzureRunIsNew(state, source);
  return {
    ...state,
    runs: [{
      id: runId, card: String(source.id), title: source.title, executor,
      stage: 'approval', source, plans: [plan], events: [{
        title: 'Plano v1 pronto',
        detail: `Gerado por ${executor} a partir da revisão ${source.revision} do card.`,
        at: new Date().toISOString(),
      }],
    }, ...state.runs],
  };
}
