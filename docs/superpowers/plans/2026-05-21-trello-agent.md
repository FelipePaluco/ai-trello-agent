# Trello Bug Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CLI Node/TS que recebe URLs/IDs de cards Trello, lê título/descrição/imagens, e em paralelo cria worktree+branch, dispara `claude -p` pra corrigir o bug no repo do client, commita, push e abre PR.

**Architecture:** Orquestrador Node 18+/TypeScript. Um módulo por responsabilidade (config, trello, git, claude, pr, card-runner, index). Cada card roda isolado via `git worktree` + branch `beats-<slug>`. Cards rodam em paralelo com `Promise.all`; falha de um não derruba os outros.

**Tech Stack:** Node.js 18+ (fetch nativo), TypeScript, tsx (run direto), dotenv, vitest (só funções puras), `claude` CLI, `gh` CLI, `git`.

---

## File Structure

- `package.json` — deps, scripts (`dev`, `build`, `test`).
- `tsconfig.json` — config TS estrita, ESM.
- `.env.example` — modelo de variáveis (sem segredos reais).
- `src/config.ts` — carrega/valida `.env`.
- `src/trello.ts` — client Trello + `extractCardId`, `slugify`.
- `src/git.ts` — worktree/commit/push.
- `src/claude.ts` — monta prompt + spawn `claude -p`.
- `src/pr.ts` — `gh pr create`.
- `src/card-runner.ts` — orquestra 1 card.
- `src/index.ts` — CLI + paralelismo + relatório.
- `test/pure.test.ts` — testes de `extractCardId` e `slugify`.

---

### Task 1: Scaffold do projeto

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `.env.example`

- [ ] **Step 1: Criar `package.json`**

```json
{
  "name": "trello-bug-agent",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "bin": { "trello-agent": "./src/index.ts" },
  "scripts": {
    "dev": "tsx src/index.ts",
    "build": "tsc -p tsconfig.json",
    "test": "vitest run"
  },
  "dependencies": {
    "dotenv": "^16.4.5"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "@types/node": "^20.14.0"
  }
}
```

- [ ] **Step 2: Criar `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": ".",
    "types": ["node"]
  },
  "include": ["src", "test"]
}
```

- [ ] **Step 3: Criar `.env.example`**

```
# Trello REST API: precisa key + token (token != OAuth secret)
TRELLO_KEY=sua_key_aqui
TRELLO_TOKEN=seu_token_aqui

# Caminho absoluto do repo do client
CLIENT_REPO_PATH=D:\Open Tibia-Stuff\IglaOTS\IglaOTC

# Branch base dos PRs
BASE_BRANCH=beats-main
```

- [ ] **Step 4: Instalar deps**

Run: `npm install`
Expected: `node_modules/` criado, sem erros.

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.json .env.example package-lock.json
git commit -m "chore: scaffold do projeto Node/TS"
```

---

### Task 2: Funções puras (slug + extração de ID) com testes

**Files:**
- Create: `src/trello.ts` (apenas helpers puros nesta task)
- Test: `test/pure.test.ts`

- [ ] **Step 1: Escrever teste que falha**

```ts
import { describe, it, expect } from "vitest";
import { extractCardId, slugify } from "../src/trello.js";

describe("extractCardId", () => {
  it("extrai id curto de URL", () => {
    expect(extractCardId("https://trello.com/c/AbC123xy/42-titulo")).toBe("AbC123xy");
  });
  it("aceita id puro", () => {
    expect(extractCardId("AbC123xy")).toBe("AbC123xy");
  });
  it("aceita id longo de 24 hex", () => {
    const long = "5f2e1a9b3c4d5e6f70819203";
    expect(extractCardId(long)).toBe(long);
  });
});

describe("slugify", () => {
  it("converte titulo em kebab ascii", () => {
    expect(slugify("Botão de Ataque não funciona!")).toBe("botao-de-ataque-nao-funciona");
  });
  it("trunca em 50 chars", () => {
    expect(slugify("a".repeat(80)).length).toBeLessThanOrEqual(50);
  });
  it("fallback quando vazio", () => {
    expect(slugify("!!!")).toBe("card");
  });
});
```

- [ ] **Step 2: Rodar teste, ver falhar**

Run: `npx vitest run test/pure.test.ts`
Expected: FAIL — `extractCardId`/`slugify` não exportados.

- [ ] **Step 3: Implementar helpers**

```ts
// src/trello.ts (início do arquivo)
export function extractCardId(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/trello\.com\/c\/([A-Za-z0-9]+)/);
  if (urlMatch) return urlMatch[1];
  return trimmed;
}

export function slugify(title: string): string {
  const ascii = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const truncated = ascii.slice(0, 50).replace(/-+$/g, "");
  return truncated.length > 0 ? truncated : "card";
}
```

- [ ] **Step 4: Rodar teste, ver passar**

Run: `npx vitest run test/pure.test.ts`
Expected: PASS (6 testes).

- [ ] **Step 5: Commit**

```bash
git add src/trello.ts test/pure.test.ts
git commit -m "feat: helpers extractCardId e slugify com testes"
```

---

### Task 3: Config loader

**Files:**
- Create: `src/config.ts`

- [ ] **Step 1: Implementar config**

```ts
import "dotenv/config";

export interface Config {
  trelloKey: string;
  trelloToken: string;
  clientRepoPath: string;
  baseBranch: string;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return v.trim();
}

export function loadConfig(): Config {
  return {
    trelloKey: required("TRELLO_KEY"),
    trelloToken: required("TRELLO_TOKEN"),
    clientRepoPath: required("CLIENT_REPO_PATH"),
    baseBranch: process.env.BASE_BRANCH?.trim() || "beats-main",
  };
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/config.ts
git commit -m "feat: loader de config a partir do .env"
```

---

### Task 4: Trello client (busca card + download de imagens)

**Files:**
- Modify: `src/trello.ts` (adicionar client abaixo dos helpers)

- [ ] **Step 1: Adicionar tipos e client ao `src/trello.ts`**

```ts
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export interface TrelloAttachment {
  id: string;
  name: string;
  url: string;
  isImage: boolean;
}

export interface TrelloCard {
  id: string;
  name: string;
  desc: string;
  url: string;
  attachments: TrelloAttachment[];
}

export class TrelloClient {
  constructor(private key: string, private token: string) {}

  private auth(): string {
    return `key=${this.key}&token=${this.token}`;
  }

  async getCard(idOrUrl: string): Promise<TrelloCard> {
    const id = extractCardId(idOrUrl);
    const url = `https://api.trello.com/1/cards/${id}?attachments=true&${this.auth()}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Trello getCard ${id} falhou: ${res.status} ${res.statusText}`);
    }
    const data: any = await res.json();
    const attachments: TrelloAttachment[] = (data.attachments ?? []).map((a: any) => ({
      id: a.id,
      name: a.name ?? a.id,
      url: a.url,
      isImage: Boolean(a.url) && /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(a.url),
    }));
    return { id: data.id, name: data.name, desc: data.desc ?? "", url: data.url, attachments };
  }

  async downloadImage(att: TrelloAttachment, destPath: string): Promise<void> {
    const res = await fetch(att.url, {
      headers: { Authorization: `OAuth oauth_consumer_key="${this.key}", oauth_token="${this.token}"` },
    });
    if (!res.ok) {
      throw new Error(`Download de anexo ${att.name} falhou: ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(destPath), { recursive: true });
    await writeFile(destPath, buf);
  }
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Garantir que testes puros ainda passam**

Run: `npx vitest run test/pure.test.ts`
Expected: PASS (6 testes).

- [ ] **Step 4: Commit**

```bash
git add src/trello.ts
git commit -m "feat: TrelloClient getCard e downloadImage"
```

---

### Task 5: Git ops (worktree/commit/push)

**Files:**
- Create: `src/git.ts`

- [ ] **Step 1: Implementar git ops**

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function git(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["-C", repoPath, ...args], { maxBuffer: 10 * 1024 * 1024 });
  return stdout.trim();
}

export async function addWorktree(repoPath: string, worktreePath: string, branch: string, base: string): Promise<void> {
  await git(repoPath, ["worktree", "add", "-b", branch, worktreePath, base]);
}

export async function removeWorktree(repoPath: string, worktreePath: string): Promise<void> {
  await git(repoPath, ["worktree", "remove", "--force", worktreePath]);
}

export async function hasChanges(worktreePath: string): Promise<boolean> {
  const out = await git(worktreePath, ["status", "--porcelain"]);
  return out.length > 0;
}

export async function commitAll(worktreePath: string, message: string): Promise<void> {
  await git(worktreePath, ["add", "-A"]);
  await git(worktreePath, ["commit", "-m", message]);
}

export async function pushBranch(worktreePath: string, branch: string): Promise<void> {
  await git(worktreePath, ["push", "-u", "origin", branch]);
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/git.ts
git commit -m "feat: operacoes git (worktree, commit, push)"
```

---

### Task 6: Claude headless runner

**Files:**
- Create: `src/claude.ts`

- [ ] **Step 1: Implementar montagem de prompt + spawn**

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TrelloCard } from "./trello.js";

const exec = promisify(execFile);

export function buildPrompt(card: TrelloCard, imagePaths: string[]): string {
  const imgs = imagePaths.length
    ? `\n\nImagens anexas (leia com a ferramenta Read):\n${imagePaths.map((p) => `- ${p}`).join("\n")}`
    : "";
  return [
    "Você está no repositório do OTClient (IglaOTC). Investigue e corrija o bug descrito abaixo.",
    "Siga as regras do CLAUDE.md do projeto. NÃO compile nem builde o projeto.",
    "Ao terminar, deixe as alterações prontas para commit (não precisa commitar você mesmo).",
    "",
    `# Card: ${card.name}`,
    "",
    "## Descrição",
    card.desc || "(sem descrição)",
    imgs,
  ].join("\n");
}

export interface ClaudeResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function runClaude(worktreePath: string, prompt: string): Promise<ClaudeResult> {
  try {
    const { stdout, stderr } = await exec(
      "claude",
      ["-p", prompt, "--permission-mode", "acceptEdits"],
      { cwd: worktreePath, maxBuffer: 50 * 1024 * 1024 }
    );
    return { exitCode: 0, stdout, stderr };
  } catch (err: any) {
    return { exitCode: err.code ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? String(err) };
  }
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/claude.ts
git commit -m "feat: runner do claude headless + montagem de prompt"
```

---

### Task 7: PR via gh CLI

**Files:**
- Create: `src/pr.ts`

- [ ] **Step 1: Implementar createPR**

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function createPR(
  worktreePath: string,
  base: string,
  branch: string,
  title: string,
  body: string
): Promise<string> {
  const { stdout } = await exec(
    "gh",
    ["pr", "create", "--base", base, "--head", branch, "--title", title, "--body", body],
    { cwd: worktreePath, maxBuffer: 10 * 1024 * 1024 }
  );
  return stdout.trim();
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/pr.ts
git commit -m "feat: criacao de PR via gh CLI"
```

---

### Task 8: Card runner (orquestra 1 card)

**Files:**
- Create: `src/card-runner.ts`

- [ ] **Step 1: Implementar orquestração de um card**

```ts
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TrelloClient, slugify, type TrelloCard } from "./trello.js";
import { addWorktree, removeWorktree, hasChanges, commitAll, pushBranch } from "./git.js";
import { buildPrompt, runClaude } from "./claude.js";
import { createPR } from "./pr.js";
import type { Config } from "./config.js";

export interface CardResult {
  cardName: string;
  branch: string;
  status: "success" | "no-changes" | "error";
  prUrl?: string;
  worktreePath?: string;
  error?: string;
}

export async function runCard(cfg: Config, trello: TrelloClient, idOrUrl: string): Promise<CardResult> {
  let card: TrelloCard;
  try {
    card = await trello.getCard(idOrUrl);
  } catch (err: any) {
    return { cardName: idOrUrl, branch: "-", status: "error", error: `getCard: ${err.message}` };
  }

  const slug = slugify(card.name);
  const branch = `beats-${slug}`;
  const worktreePath = join(tmpdir(), "trello-agent", `${card.id}-${slug}`);

  try {
    await addWorktree(cfg.clientRepoPath, worktreePath, branch, cfg.baseBranch);

    const imagePaths: string[] = [];
    const imgAtts = card.attachments.filter((a) => a.isImage);
    for (let i = 0; i < imgAtts.length; i++) {
      const att = imgAtts[i];
      const ext = att.url.split(".").pop()?.split("?")[0] ?? "png";
      const dest = join(worktreePath, ".trello-images", `${i}.${ext}`);
      await trello.downloadImage(att, dest);
      imagePaths.push(dest);
    }

    const prompt = buildPrompt(card, imagePaths);
    const result = await runClaude(worktreePath, prompt);
    if (result.exitCode !== 0) {
      return { cardName: card.name, branch, status: "error", worktreePath, error: `claude saiu ${result.exitCode}: ${result.stderr.slice(0, 500)}` };
    }

    if (!(await hasChanges(worktreePath))) {
      return { cardName: card.name, branch, status: "no-changes", worktreePath };
    }

    await commitAll(worktreePath, `fix: ${card.name}\n\nCard: ${card.url}`);
    await pushBranch(worktreePath, branch);
    const prUrl = await createPR(worktreePath, cfg.baseBranch, branch, `fix: ${card.name}`, `Card: ${card.url}\n\n${card.desc}`);

    await removeWorktree(cfg.clientRepoPath, worktreePath);
    return { cardName: card.name, branch, status: "success", prUrl };
  } catch (err: any) {
    return { cardName: card.name, branch, status: "error", worktreePath, error: err.message };
  }
}
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Commit**

```bash
git add src/card-runner.ts
git commit -m "feat: card-runner orquestra fluxo completo de 1 card"
```

---

### Task 9: CLI + paralelismo + relatório

**Files:**
- Create: `src/index.ts`

- [ ] **Step 1: Implementar entry point**

```ts
import { loadConfig } from "./config.js";
import { TrelloClient } from "./trello.js";
import { runCard, type CardResult } from "./card-runner.js";

async function main() {
  const args = process.argv.slice(2);
  if (args[0] !== "run" || args.length < 2) {
    console.error("Uso: trello-agent run <cardUrl|id> [<card2> ...]");
    process.exit(2);
  }
  const cards = args.slice(1);
  const cfg = loadConfig();
  const trello = new TrelloClient(cfg.trelloKey, cfg.trelloToken);

  console.log(`Processando ${cards.length} card(s) em paralelo...`);
  const results: CardResult[] = await Promise.all(cards.map((c) => runCard(cfg, trello, c)));

  console.log("\n=== Relatório ===");
  for (const r of results) {
    if (r.status === "success") {
      console.log(`✅ ${r.cardName} → ${r.branch} → ${r.prUrl}`);
    } else if (r.status === "no-changes") {
      console.log(`⚠️  ${r.cardName} → ${r.branch} → sem mudanças (worktree: ${r.worktreePath})`);
    } else {
      console.log(`❌ ${r.cardName} → ${r.branch} → ERRO: ${r.error}`);
      if (r.worktreePath) console.log(`   worktree preservado: ${r.worktreePath}`);
    }
  }
  const failed = results.filter((r) => r.status === "error").length;
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Erro fatal:", err.message);
  process.exit(1);
});
```

- [ ] **Step 2: Verificar typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: sem erros.

- [ ] **Step 3: Verificar CLI sem args mostra uso**

Run: `npx tsx src/index.ts`
Expected: imprime "Uso: trello-agent run ..." e sai com código 2.

- [ ] **Step 4: Commit**

```bash
git add src/index.ts
git commit -m "feat: CLI com paralelismo e relatorio final"
```

---

### Task 10: README + smoke manual

**Files:**
- Create: `README.md`

- [ ] **Step 1: Escrever README**

```markdown
# Trello Bug Agent

Recebe URLs/IDs de cards Trello, lê título/descrição/imagens, e em paralelo:
cria worktree+branch `beats-<slug>` no repo do client, dispara `claude -p` pra
corrigir o bug, commita, push e abre PR.

## Setup

1. `npm install`
2. Copie `.env.example` → `.env` e preencha:
   - `TRELLO_KEY` / `TRELLO_TOKEN` (REST API: key + token, não OAuth secret)
   - `CLIENT_REPO_PATH` (repo do client)
   - `BASE_BRANCH` (default `beats-main`)
3. `claude` e `gh` CLIs instalados e autenticados.

## Uso

```
npx tsx src/index.ts run https://trello.com/c/AbC123xy
npx tsx src/index.ts run AbC123xy XyZ456ab   # paralelo
```

## Notas

- Worktrees ficam em `%TEMP%/trello-agent/`. Em erro, worktree é preservado.
- Branch já existente faz a task daquele card falhar (sem sobrescrever).
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: README de setup e uso"
```

- [ ] **Step 3: Smoke manual (usuário)**

Rodar contra 1 card de teste real e verificar relatório final + PR criado.
Não automatizável — validação manual.

---

## Notas de execução

- Testes automáticos só nas funções puras (Task 2). Resto valida manual (cultura do projeto).
- Pré-requisitos de runtime: `claude` CLI e `gh` CLI autenticados; `git` com worktree.
- Branch existente colide → card falha sem sobrescrever (isolamento por slug+id).
