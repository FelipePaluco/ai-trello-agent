# Trello Bug Agent — Design

Data: 2026-05-21

## Objetivo

Agente de automação que recebe uma ou mais URLs/IDs de cards do Trello, lê título,
descrição e imagens anexas de cada card, e dispara o Claude Code (headless) para
investigar e corrigir o bug no repositório do OTClient (IglaOTC). Ao final, commita,
faz push da branch e abre um Pull Request no GitHub. Cards são processados em paralelo.

O usuário valida e testa manualmente; o agente não roda testes automáticos nem builda.

## Não-objetivos (YAGNI)

- Sem poll automático, webhook ou agendamento — disparo é manual por CLI.
- Sem comentar no card nem mover de lista no Trello.
- Sem suíte de testes automatizada do código corrigido.
- Sem build/compilação do client (CLAUDE.md proíbe build sem pedido explícito).

## Arquitetura

Projeto Node.js/TypeScript separado, fora do repo do client, em
`D:\Open Tibia-Stuff\IglaOTS\trello-agent`. Referencia o repo do client via config
(`CLIENT_REPO_PATH`).

### Fluxo por card (executados em paralelo via `Promise.all`)

```
CLI: agent run <cardUrl|id> [<card2> ...]
  └─ por card:
       1. Trello API → busca card (nome, desc, attachments)
       2. baixa imagens anexas → pasta temp dentro do worktree
       3. git worktree add → branch beats-<slug-do-card>
       4. spawn `claude -p "<prompt>"` no dir do worktree
       5. commit das mudanças
       6. push da branch para o remoto
       7. gh pr create (base: beats-main)
       8. remove worktree (branch permanece no remoto)
  └─ relatório final: card → branch → URL do PR (ou erro)
```

Em erro num passo, o worktree NÃO é removido (fica para inspeção) e o card entra no
relatório como falha, sem derrubar os demais cards.

## Componentes

Cada arquivo tem uma responsabilidade única e é testável isoladamente.

- `src/config.ts` — carrega `.env`: `TRELLO_KEY`, `TRELLO_TOKEN`, `CLIENT_REPO_PATH`,
  `BASE_BRANCH` (default `beats-main`). Valida presença das variáveis obrigatórias.
- `src/trello.ts` — client da Trello REST API: `getCard(id)`, `getAttachments(id)`,
  `downloadImage(url, destPath)`. Extrai ID de card a partir de URL ou ID puro.
- `src/git.ts` — operações git no repo do client: `addWorktree(branch, path)`,
  `removeWorktree(path)`, `commitAll(message)`, `pushBranch(branch)`.
- `src/claude.ts` — monta o prompt e faz `spawn` de `claude -p` no dir do worktree;
  captura stdout/stderr e código de saída.
- `src/pr.ts` — `createPR(branch, base, title, body)` via `gh pr create`.
- `src/card-runner.ts` — orquestra os 8 passos de um único card; retorna resultado
  (sucesso com URL do PR, ou falha com erro e caminho do worktree preservado).
- `src/index.ts` — CLI: parseia args, valida config, roda `Promise.all` dos cards,
  imprime relatório final.

## Convenções

- **Branch**: prefixo obrigatório `beats` (CLAUDE.md). Formato `beats-<slug-do-card>`,
  slug derivado do título do card (kebab-case, ascii, truncado).
- **PR base**: `beats-main`.
- **Idioma**: respostas/commits seguem CLAUDE.md do client.

## Prompt do Claude headless

Texto montado contendo:

- Título e descrição do card.
- Caminhos locais das imagens baixadas (Claude Code lê imagens via Read).
- Instrução de contexto: "Você está no repositório do OTClient (IglaOTC). Investigue e
  corrija o bug descrito abaixo. Siga as regras do CLAUDE.md do projeto. NÃO compile nem
  builde. Ao terminar, deixe as alterações prontas para commit."

`claude -p` roda no diretório do worktree, herdando permissões de edição/git/grep do
Claude Code.

## Tratamento de erros e isolamento

- Falha de um card não afeta os outros (Promises isoladas); erro registrado no relatório.
- Worktree + branch nomeados por card → sem colisão entre execuções paralelas.
- Em falha no meio do fluxo, worktree é preservado para inspeção manual.
- Card sem imagem ou sem descrição: segue com o que houver.

## Segurança

- `TRELLO_KEY`, `TRELLO_TOKEN` e demais segredos vivem em `.env`, listado no
  `.gitignore`. Nunca commitados.
- A chave/segredo Trello expostos em chat devem ser regenerados antes do uso.
- Trello REST API exige `key` + `token` (não o OAuth secret). Setup: gerar token na
  página de admin de Power-Ups ou via fluxo de autorização único.

## Setup / dependências

- Node.js + TypeScript. Libs mínimas: cliente HTTP (fetch nativo do Node 18+),
  dotenv. CLI args via parsing simples (sem framework pesado).
- `claude` CLI e `gh` CLI instalados e autenticados no ambiente.
- `git` com suporte a worktree (padrão).

## Testes

Sem suíte automatizada para o código corrigido (validação manual pelo usuário).
Opcional: 1 smoke test manual do agente (rodar contra um card de teste).
