# Agentix — Plano de desenvolvimento

## Objetivo do piloto

Entregar um aplicativo Electron para macOS em que você inicia uma execução a partir de um card do Azure DevOps, aprova o plano na interface e recebe o card em **Staff** com um PR revisável e evidências de testes locais e em QA. O piloto começa com um board, um repositório, um aprovador e um workflow de Desenvolvimento. Um segundo executor de IA entra depois que o primeiro card completa o ciclo.

O Agentix usa o Git flow documentado pela equipe. A feature nasce de `main`, o PR aponta para `main`, a integração em `develop` alimenta QA e a passagem para Staff ocorre após as verificações. O merge em `main` e o deploy de produção seguem o processo de release da equipe. [Git flow da equipe](../../../repositorios/git-flow.md)

## Fluxo do usuário

1. Em **Nova execução**, colar o link ou informar o ID do card, conferir repositório e workflow e escolher o executor. O Agentix verifica se o item está elegível, reserva a execução e move o card para **Em desenvolvimento**.
2. Em **Caixa de entrada**, abrir **Plano pronto para revisão**. O plano mostra critérios de aceite, abordagem, riscos, comandos de verificação e cenários de QA. **Solicitar ajustes** cria uma nova versão. **Aprovar plano vN** registra a decisão e libera a implementação daquela versão. Mudança material no escopo pede nova aprovação.
3. Em **Execuções**, acompanhar checkout, implementação, testes, PR, integração em `develop`, deploy e validação de QA. A aba **Atividade** mostra eventos e mensagens. **Evidências** exibe revisão do código, resultados, links e pendências.
4. Ao concluir, abrir a notificação **Pronto para Staff**. O card tem o PR vinculado e o resultado de QA. A revisão Staff e a mudança posterior para a coluna **QA** ficam com o responsável humano no piloto.

### Interface da primeira versão

| Tela | Entrega |
|---|---|
| Execuções | Filtros por status, agente e executor. Cada linha mostra card, etapa, pendência e última atividade. |
| Caixa de entrada | Pedidos de aprovação e esclarecimento, bloqueios e notificações de entrega. Cada item abre a ação correspondente no detalhe. |
| Detalhe | Linha do tempo, planos versionados, mensagens, evidências e ações de aprovar, pedir ajustes, retomar ou cancelar quando aplicáveis. |
| Agentes e Workflows | Catálogo com Desenvolvedor disponível, Staff e QA planejados. O workflow ativo mostra etapas, aprovações e entregáveis. |
| Configurações | Diagnóstico dos CLIs e do Azure, configuração do repo piloto e limite de concorrência. O seletor **Claro / Escuro**, acessível no topo, aplica o tema a todas as telas e persiste a preferência. |

## Arquitetura proposta

```mermaid
flowchart LR
    UI["Electron · React"] -->|IPC tipado| Main["Processo principal"]
    Main --> Worker["Worker Node.js"]
    Worker --> DB[("SQLite")]
    Worker --> Runner["Executor de IA em checkout isolado"]
    Worker --> Azure["Azure Boards · Repos · Pipelines"]
    Azure --> QA["Deploy e testes em QA"]
    Worker -->|eventos e pendências| Main
    Main -->|atualização e notificações| UI
```

- **Aplicativo.** Electron, React, TypeScript, Vite e Electron Forge. Usar a estrutura do ArcFlow como referência para empacotamento e IPC. Manter a lógica do workflow fora do renderer. A interface recebe dados e envia comandos específicos via preload, como `startRun`, `approvePlan` e `retryStep`. [Referência local do ArcFlow](../../../repositorios/arcflow-desktop/README.md)
- **Worker.** Processo filho supervisionado pelo processo principal. Executa transições permitidas, reconcilia operações no Azure antes de repetir uma escrita e emite eventos para a interface. Fechar a janela mantém o app na barra de menus. Ao reabrir o app após encerramento ou reinício, o worker consulta os recursos já registrados e retoma as etapas recuperáveis.
- **Estado.** SQLite local com migrações para execuções, tentativas por etapa, versões do plano, decisões, mensagens e referências a recursos externos. Gravar a associação entre card, branch, revisão da feature, PR, execução da pipeline e artefato implantado. Manter a preferência de tema no perfil local e as credenciais no armazenamento seguro do sistema ou no mecanismo corporativo aprovado.
- **Execução isolada.** Um clone por execução, em ambiente com acesso ao workspace, dependências permitidas e credenciais estritamente necessárias ao fornecedor de IA. O orquestrador faz as operações de Git remoto e Azure fora desse ambiente. Durante o planejamento, o executor recebe acesso de leitura ao código. O worker valida os resultados de build e testes a partir dos comandos e relatórios do repositório.
- **Configuração por repositório.** Mapear board e tipo do item, campo de coluna da equipe, repositório, branches, comandos de teste, política de integração em `develop`, pipeline de QA e como identificar a versão implantada. Validar essa configuração antes do primeiro card real. A estrutura local da pipeline faz de `stix-accrual-consumer-v3` um candidato para a prova técnica. [Pipeline candidata](../../../repositorios/stix-accrual-consumer-v3/pipelines/azure-pipelines.yml)

### Contratos para adicionar agentes

| Conceito | Contrato inicial |
|---|---|
| Agente | Papel, tipo de entrada, permissões autorizadas e formato de entrega. Desenvolvedor recebe um card. Staff pode receber um PR. QA pode receber card, cenários e versão implantada. |
| Workflow | Definição versionada de etapas, transições, condições de aprovação e evidências. Uma execução fica vinculada à versão em que foi criada. |
| Executor | Adaptador do CLI com diagnóstico de disponibilidade, execução com prazo e cancelamento, resultado estruturado e dados de uso quando disponíveis. |

O primeiro adaptador proposto é **Kiro**, condicionado à autenticação corporativa em modo headless. O segundo executor é **Claude Code**, selecionável para gerar e revisar planos. Codex e Copilot ficam como opções de integração posterior. A mesma interface de execução e os mesmos testes de contrato cobrem cada adaptador implementado.

### Transições e retomada

| Passagem | Condição para avançar |
|---|---|
| Recebido → Em desenvolvimento | Item elegível, repositório autorizado e reserva do card. No piloto, a reserva local impede duplicidade no mesmo Mac. Uma futura execução em múltiplos hosts exige reserva compartilhada. |
| Plano → Código | Decisão registrada para a versão atual do plano. Critérios de aceite alterados materialmente exigem revisão. |
| Código → PR | Testes locais obrigatórios bem-sucedidos. Publica a feature e abre ou recupera o PR em rascunho para `main`, com vínculo nativo ao work item. |
| PR → QA | Integração da revisão da feature em `develop`, respeitando as políticas do repo. Acompanha a pipeline disparada pela integração. Quando o repo exige disparo manual, registra o ID da execução iniciada. |
| QA → Staff | Deploy confirmado, versão observada compatível com a revisão integrada, cenários obrigatórios aprovados e evidências publicadas. Confere se a feature continua na revisão testada, retira o PR de rascunho e confirma a transição no board. |

Conflito de merge, autenticação vencida, política pendente, teste falhando ou revisão divergente geram um estado visível com próximo passo. Uma falha parcial preserva as referências já obtidas e permite retomar sem duplicar PR ou pipeline. Cancelar interrompe o trabalho local e etapas futuras. Se o código já entrou em `develop` ou a pipeline foi disparada, a interface informa esses efeitos e oferece os links correspondentes.

## Sequência de implementação

| Marco | Trabalho | Critério de aceite |
|---|---|---|
| **0. Verificar a integração real** | Confirmar board e colunas, credenciais, proteção de branches, pipeline acionada por `develop` e mecanismo para observar a versão implantada. Rodar um CLI autorizado contra um repo de teste. | Configuração do piloto validada e um teste automatizável consegue identificar a versão em QA. |
| **1. Construir o aplicativo navegável** | Criar o projeto Agentix e as telas. Implementar tema claro e escuro, comandos IPC, worker, persistência e notificações com adaptadores simulados. | Uma execução de exemplo percorre plano, pedido de ajuste, nova versão, aprovação e mudança de etapa. Reabrir o app preserva estado e tema. |
| **2. Entregar do card ao PR** | Integrar Azure Boards e Azure Repos, implementar o primeiro adaptador de IA, preparar o checkout, rodar os testes locais e abrir o PR vinculado. | Um card real percorre o fluxo até um PR em rascunho para `main`. A aprovação de uma versão antiga do plano é rejeitada. Retomar após interrupção recupera o PR existente. |
| **3. Entregar do PR a Staff** | Integrar em `develop`, acompanhar pipeline e revisão implantada, executar testes de QA, publicar evidências e avançar o card. | Um card real chega a Staff. Num segundo cenário, teste falho ou versão divergente mantém o card em desenvolvimento e explica o bloqueio. |
| **4. Comparar fornecedores e preparar o piloto** | Adicionar o segundo CLI, empacotar para macOS, medir uso e exercitar retomadas. Validar dois desenvolvimentos em paralelo com serialização da integração, deploy e validação de QA. | A mesma interface executa o workflow com o segundo CLI. Duas tarefas coexistem sem validar o ambiente errado. A equipe consegue instalar o piloto e inspecionar o histórico. |

Começar com uma execução por vez. O segundo worker depende de conseguir coordenar a QA compartilhada também com deploys iniciados fora do Agentix. Se o ambiente puder mudar durante um teste, o worker compara a versão antes e depois da validação e invalida a evidência se ela tiver mudado.

## Verificação e avaliação

- **Testes de domínio.** Transições, aprovação por versão, limites de concorrência e retomada depois de falha entre a escrita no Azure e o registro local.
- **Testes de integração.** Ambientes de teste para Azure e CLI. Cobrir card inelegível, conflito em `develop`, PR existente, timeout, deploy falho e revisão implantada divergente.
- **Teste de interface.** Nova execução, revisão pela caixa de entrada, pedido de ajuste, aprovação, troca de tema e persistência após reinício.
- **Piloto acompanhado.** Usar de 5 a 10 cards simples. Medir tempo do início até Staff, intervenções humanas, retrabalho no review, uso de IA e minutos de execução e pipeline. Registrar motivos de bloqueio. Comparar fornecedores depois de rodar tarefas de complexidade semelhante.

**Estimativa inicial para uma pessoa:** quatro a seis semanas para o piloto empacotado, incluindo adaptação ao primeiro repositório, validação da pipeline e segundo CLI. Reestimar após o marco 0. Acesso corporativo, políticas de integração e capacidade de observar o artefato em QA são as principais dependências. Staff automatizado, QA como agente e execução corporativa em múltiplos hosts entram depois de avaliar o piloto.
