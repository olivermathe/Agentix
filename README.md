# Agentix

Agentix é um aplicativo desktop para criar, organizar e usar agentes de IA. Cada agente tem seu próprio prompt, perguntas sugeridas e acesso a skills, ferramentas HTTP, servidores MCP e outros agentes. Você pode alternar entre **Claude Code, Codex, GitHub Copilot e Kiro** na mesma conversa.

## Rodar no macOS

Com Node.js 20 ou superior e npm instalados, execute na raiz do projeto.

```sh
npm ci
npm start
```

Instale o CLI de pelo menos um executor e entre na sua conta em **Conexões**. Você também pode usar uma sessão já autenticada no terminal. As consultas pela integração HTTP do Azure Boards usam a sessão do Azure CLI. O MCP local do Azure DevOps usa o login Microsoft do próprio servidor.

## Criar um agente

1. Em **Agentes → Novo agente**, preencha nome, descrição, prompt inicial e executor padrão.
2. Adicione **Perguntas frequentes** para criar atalhos no início do chat.
3. Vincule os **MCPs**, as **skills**, as **ferramentas HTTP** e os **agentes** que ele poderá usar. Vincular um MCP disponibiliza todas as ferramentas do servidor conectado.
4. Salve e clique em **Conversar** para começar um chat novo.

## Skills, ferramentas e MCPs

| Recurso | Onde configurar | Como funciona |
| --- | --- | --- |
| **Skills** | **Skills → Nova skill** | Guardam instruções reutilizáveis. Vincule ao agente ou use `/nome-da-skill` em uma mensagem para ativá-la naquele turno. |
| **Ferramentas HTTP** | **Ferramentas → Nova ferramenta** | Cadastre e teste uma operação GET com parâmetros na URL. A autenticação pode usar token Bearer ou um cabeçalho personalizado. Vincule a ferramenta no editor do agente. |
| **MCPs** | **Ferramentas → Conectar MCP** | Escolha um servidor do catálogo, adicione uma URL Streamable HTTP ou informe um comando local via `stdio`. Conexões remotas podem usar token Bearer ou OAuth. |

Em **Ferramentas → Conectar MCP**, o catálogo inclui o **GitHub oficial em modo de leitura** e o **Azure DevOps local**. Para conectar o Azure DevOps local, informe a organização e faça login com sua conta Microsoft quando o navegador abrir. Depois, vincule o MCP ao agente que vai consultar os boards ou repositórios.

### Como o executor usa os recursos

A cada mensagem, o Agentix configura uma sessão temporária para o CLI escolhido. MCPs vinculados, ferramentas HTTP, operações da pasta de trabalho e delegação são disponibilizados por MCP nessa sessão. As skills são carregadas a partir de arquivos `SKILL.md` temporários. O próprio modelo decide quais ferramentas chamar e quais skills usar durante a execução.

Ao delegar uma tarefa, cada agente filho usa seu executor e seus próprios vínculos. Ele herda a **pasta de trabalho**, o **modo Leitura ou Edição** e a **permissão de gerar anexos** da conversa do administrador. As alterações e os anexos são apresentados na conversa principal.

## Conversas, arquivos e permissões

- **Histórico**. Reabra, renomeie ou fixe chats pelo menu lateral. O histórico fica no SQLite local e é enviado como contexto ao executor selecionado quando você troca de modelo.
- **Pasta de trabalho**. Em **Leitura**, agentes podem listar pastas e ler arquivos de texto. Em **Edição**, podem preparar alterações que o Agentix aplica ao concluir a mensagem principal e exibe no chat.
- **Gerar anexos**. Em **Permissões**, habilite a criação de arquivos pela sessão do CLI. Os arquivos aparecem no chat e, se a pasta de trabalho estiver em **Edição**, o Agentix também os copia para ela.
- **Atividade e diagnóstico**. O chat registra as chamadas de ferramentas e mostra o consumo de tokens quando o executor o informa. Em **Permissões → Debug mode**, você pode salvar os logs da execução localmente.

## Desenvolvimento

```sh
npm run check
npm run package
```

O primeiro comando verifica o TypeScript. O segundo empacota o aplicativo com Electron Forge e grava o resultado em `out/`. As integrações e a persistência ficam em `src/main`, a interface em `src/renderer` e a comunicação com o processo principal em `src/preload`.

**Fluxo anterior** permanece disponível na barra lateral para consultar as execuções do piloto de planejamento e implementação.
