import { join } from "node:path";
import { tmpdir } from "node:os";
import { TrelloClient, slugify, type TrelloCard } from "./trello.js";
import { addWorktree, removeWorktree, hasChanges, commitAll, pushBranch } from "./git.js";
import { buildPrompt, runClaude, classifyCard } from "./claude.js";
import { createPR } from "./pr.js";
import type { Config } from "./types/config.js";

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

  const { type, subject } = await classifyCard(card, cfg.clientRepoPath);
  const headline = subject || card.name;
  const slug = slugify(headline);
  const branch = `${type}/${slug}`;
  const commitTitle = `${type}: ${headline}`;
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
      return { cardName: card.name, branch, status: "error", worktreePath, error: `claude exited ${result.exitCode}: ${result.stderr.slice(0, 500)}` };
    }

    if (!(await hasChanges(worktreePath))) {
      return { cardName: card.name, branch, status: "no-changes", worktreePath };
    }

    await commitAll(worktreePath, `${commitTitle}\n\nCard: ${card.url}`);
    await pushBranch(worktreePath, branch);
    const prUrl = await createPR(worktreePath, cfg.baseBranch, branch, commitTitle, `Card: ${card.url}\n\n${card.desc}`);

    await removeWorktree(cfg.clientRepoPath, worktreePath);
    return { cardName: card.name, branch, status: "success", prUrl };
  } catch (err: any) {
    return { cardName: card.name, branch, status: "error", worktreePath, error: err.message };
  }
}
