# Agentix

Aplicativo local para operar workflows de engenharia com agentes de IA.

## Rodar no macOS

Instale as dependências com `npm ci` e mantenha o Azure CLI e pelo menos um executor (Kiro, Codex, GitHub Copilot ou Claude Code) instalado para usar cards reais.

```sh
npm start
```

Em **Conexões**, use os botões para entrar no Azure DevOps, Kiro, Codex, Copilot ou Claude Code com a sessão correspondente. O botão inicia o CLI correspondente e a autenticação é concluída no navegador oficial com sua conta de trabalho. Depois do retorno do CLI, o app verifica a sessão. Como alternativa, você pode executar `az login`, `kiro-cli login`, `codex login`, `copilot login` ou `claude auth login` no terminal.

`npm run check` verifica o TypeScript. `npm run package` empacota o aplicativo Electron para o macOS local.

## Biblioteca de agentes

Abra **Agentes → Novo agente** para preencher a descrição, o prompt inicial e o executor padrão. Em **Perguntas frequentes**, insira uma pergunta por vez com **Adicionar**. As perguntas salvas aparecem como atalhos no início do chat.

Em **Skills**, crie instruções reutilizáveis. Vincule uma skill ao agente ou digite `/` na conversa para ativá-la naquela mensagem. A skill **Azure DevOps** usa a API para consultar cards. Exemplos de uso incluem `/azure-devops 12345` e `/azure-devops liste os cards recentes`. IDs sem link e a listagem consultam StixFidelidade / Projetos. A autenticação usa a sessão do Azure CLI.

Use **Ferramentas → Nova ferramenta** para cadastrar uma operação HTTP GET. Parâmetros vêm da URL, como em `https://api.github.com/repos/{owner}/{repo}`. Você pode escolher sem autenticação, token Bearer ou chave em um cabeçalho personalizado. O botão **Testar** mostra o status HTTP e a resposta antes de salvar. Depois, marque a ferramenta em **Skills → Editar skill**. O catálogo inclui um exemplo público do GitHub e as consultas de leitura do Azure Boards.

Em **Novo agente** ou **Editar agente**, busque servidores já conectados no campo **Adicionar MCP**. Selecionar um servidor disponibiliza todas as ferramentas dele, incluindo as que aparecerem após uma atualização do catálogo. Ao salvar um agente antigo, os vínculos anteriores de skills e ferramentas individuais são substituídos pelos MCPs selecionados.

Use **Ferramentas → Conectar MCP** para adicionar servidores Streamable HTTP. **Adicionar por URL** permite configurar conexão pública, token Bearer ou OAuth no navegador. Em OAuth, o Agentix descobre o servidor de login, usa PKCE e guarda os tokens no armazenamento seguro local. Informe um Client ID de aplicativo público quando o servidor exigir registro prévio. Com a conexão salva, use **Entrar novamente** para trocar de conta ou renovar o consentimento.

Para o **Azure DevOps local**, selecione **Ferramentas → Conectar MCP → Azure DevOps local**, informe a organização e clique em **Entrar e conectar**. O Agentix usa Node.js 20 ou superior para iniciar o pacote oficial `@azure-devops/mcp` e valida o login com uma consulta de leitura. O servidor da Microsoft abre o navegador quando precisa autenticar. O catálogo fica salvo, e a sessão fica ativa enquanto o processo local roda. Ao reabrir o Agentix, o servidor pode pedir login na primeira chamada.

Use **Adicionar comando local** para outros servidores MCP via `stdio`. Informe o executável e os argumentos em linhas separadas. Adicione apenas programas de fontes confiáveis e informe suas credenciais pelo mecanismo de autenticação do servidor.

Para o **Azure DevOps oficial remoto**, informe a organização e o Application (client) ID. No Microsoft Entra, configure um aplicativo público em **Mobile and desktop applications**, com o endereço de retorno `http://localhost:33437/callback` e **Allow public client flows** habilitado. Adicione as permissões delegadas necessárias da API **Azure DevOps MCP** e obtenha o consentimento do tenant. [Configuração do MCP remoto e permissões no Microsoft Learn](https://learn.microsoft.com/pt-br/azure/devops/mcp-server/remote-mcp-server?view=azure-devops#claude-code)

Vincule o servidor no editor do agente. As skills guardam instruções reutilizáveis e usam as ferramentas já disponíveis no agente. Em **Ferramentas**, você pode testar operações MCP individualmente.

**Conversar** abre um chat novo. Após a primeira resposta, use **Histórico de chats**, abaixo de **Conexões**, para reabrir a conversa. No histórico, clique com o botão direito ou use o menu de três pontos para renomear, fixar ou desafixar um chat. Você também pode renomear com um duplo clique no título. O seletor **Modelo** permite alternar entre Kiro, Codex, GitHub Copilot e Claude Code no mesmo chat. O Agentix guarda o histórico no SQLite e envia as mensagens e os resultados das ferramentas já registrados ao executor selecionado. O executor continua sujeito ao próprio limite de contexto. Agentes, skills, conversas e tema ficam no SQLite local. A tela **Conexões** reúne as instruções de autenticação. Consulte o [plano do MVP](docs/mvp-biblioteca.md) para o desenho do fluxo.

No cabeçalho do chat, use **Pasta de trabalho** para escolher um diretório. O modo **Leitura** permite listar pastas e consultar arquivos UTF-8. Em **Edição**, o agente prepara criações e alterações de arquivos de texto, que o Agentix aplica ao concluir a resposta e mostra na seção **Alterações em arquivos**. A pasta é salva com a conversa e fica disponível ao trocar de modelo. Os arquivos acessados são enviados como contexto ao executor escolhido.

Em **Permissões**, configure as ferramentas nativas de cada executor nesta conversa. O **Codex** vem com a geração nativa ativada e pode gerar imagens quando o modelo e a conta disponibilizam o recurso. O **Claude Code**, o **Kiro** e o **Copilot** começam com a permissão desativada. Ao habilitar **Criar arquivos**, esses executores podem usar suas ferramentas de escrita para criar arquivos como SVG, HTML e Markdown. A geração nativa usa uma pasta temporária e os arquivos ficam anexados ao chat. Com uma pasta de trabalho em **Edição**, o Agentix também copia os arquivos para ela, preservando os existentes. A configuração de permissões é independente dos MCPs vinculados e do modo da pasta de trabalho.

## Fluxo anterior

Use **Fluxo anterior** na barra lateral para acessar o planejamento e as implementações já registrados.

## Buscar um card e aprovar o plano

1. Abra **Nova execução → Azure DevOps**. Cole o link HTTPS do Azure Boards ou informe o ID. Um ID sem link consulta **StixFidelidade / Projetos**.
2. Clique em **Buscar card**. A prévia mostra título, tipo, estado, revisão, descrição, critérios de aceite e passos de reprodução quando presentes.
3. Em **Executor**, escolha **Kiro** ou **Claude Code** e clique em **Gerar plano**. Use uma sessão corporativa com acesso à execução por CLI. O Agentix envia os campos do card ao executor escolhido e roda o planner em uma pasta temporária com ferramentas e MCP desabilitados. Pedidos de ajuste reutilizam o executor daquela execução.
4. Em **Plano**, revise a abordagem, as verificações locais, os testes em QA, os riscos e as dúvidas. **Solicitar ajustes** pede uma nova versão ao executor escolhido. **Aprovar plano vN** grava a versão, a revisão do card e o horário da decisão no SQLite local.
5. Para praticar com dados simulados, selecione **Demonstração** em **Nova execução**.

## Inspecionar os prompts

Abra a aba **Prompts** de uma execução para ver o texto enviado ao CLI na geração do plano, revisão, sugestão de testes e implementação. O histórico local registra o executor, a versão do plano, o estado do processo e, quando configurados, o perfil do agente e o esquema JSON da resposta. Na prévia do card, **Ver prompt-base e histórico do card** também mostra tentativas de planejamento que falharam antes de criar a execução.

O Agentix monta os prompts por etapa e usa a seleção de modelo do CLI autenticado. No Kiro, os perfis temporários `agentix-planner` e `agentix-developer` definem as ferramentas disponíveis. No Claude Code, as opções da chamada definem o formato da resposta e as ferramentas disponíveis. A aprovação, o Git e a execução dos comandos locais são controlados pelo próprio Agentix. O histórico contém a entrada enviada pelo app, que pode incluir dados do card e do repositório.

## Implementar um plano aprovado

1. Abra a execução real com status **Plano aprovado** e clique em **Iniciar implementação**.
2. Selecione um repositório Git local. O executor sugere comandos a partir do plano e dos manifestos da base local. Revise ou edite a lista antes de iniciar. Ao colar um caminho, use **Sugerir testes** para consultar o executor.
3. O Agentix confere a revisão do card e cria uma `feature/agentix-...` a partir de `main` em um checkout separado. Quando existe o remoto `origin`, usa a `main` obtida dele. Em repositórios sem remoto, usa a `main` local.
4. Em **Evidências**, acompanhe o executor selecionado, o caminho do checkout, o diff e o resultado de cada comando local. Alterações em arquivos e resultados persistem após reabrir o app. Defina o destino em **Configurações → Checkouts de implementação**. O padrão é o diretório de dados do Agentix. Cada tentativa usa um checkout próprio.

Cada repositório só pode ter uma implementação ativa por vez no Agentix. Clones com o mesmo remoto compartilham a trava, e repositórios diferentes podem rodar simultaneamente. Azure DevOps é usado para leitura nesta etapa. Operações de PR, integração em `develop` e deploy entram nos próximos marcos.


`src/main` concentra as integrações, a persistência e as transições, `src/preload` expõe os comandos e `src/renderer` mantém as telas. Consulte o [plano de desenvolvimento](docs/plano-de-desenvolvimento.md) para as próximas etapas.

**Identidade visual** · [Ícone Encaixe](assets/agentix.png) · [Prancha de conceitos](docs/agentix-conceitos-de-logo.png)
