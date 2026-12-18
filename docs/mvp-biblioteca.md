# Agentix · MVP de biblioteca local

## Fluxo principal

Crie um agente com nome, descrição, prompt inicial, perguntas sugeridas e executor padrão. Vincule skills e fontes conforme a necessidade. Na conversa, uma pergunta sugerida preenche a caixa de mensagem e o seletor permite trocar o executor para aquele envio. A resposta entra no histórico local do agente.

## Implementação

1. Persistir agentes, skills, preferências e conversas em uma tabela SQLite própria. O fluxo anterior continua acessível pelo menu lateral.
2. Enviar cada mensagem ao CLI selecionado com o prompt do agente, skills ativas, fontes e histórico recente. A sessão e a seleção do modelo ficam com o CLI. Os adaptadores inicialmente cobrem Kiro, Codex, GitHub Copilot e Claude Code.
3. Aceitar arquivos de texto UTF-8 como cópias locais e URLs HTTP ou HTTPS que retornam texto, JSON ou XML. O executor recebe o conteúdo recuperado pelo aplicativo.
4. Editar skills com nome, comando e instruções. Uma skill pode ficar vinculada ao agente ou ser chamada com `/comando` na conversa.
5. Entregar uma skill integrada ao Azure Boards que consulta cards por ID ou link e lista itens recentes de StixFidelidade / Projetos. As consultas usam a API autenticada pelo Azure CLI.

## Avaliação

Validar criação, edição, envio com os quatro adaptadores, persistência ao reabrir, recuperação de arquivos e endpoints, consulta do Azure Boards e acesso ao fluxo anterior. Observar se o usuário consegue revisar as fontes e trocar de executor sem editar o agente.

Uma futura biblioteca compartilhada pode sincronizar os agentes, skills e metadados das fontes por workspace. Identidades, permissões de compartilhamento e sincronização de anexos são decisões dessa etapa.
