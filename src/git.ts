import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function git(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["-C", repoPath, ...args], { maxBuffer: 10 * 1024 * 1024 });
  return stdout.trim();
}

async function gitSafe(repoPath: string, args: string[]): Promise<void> {
  try {
    await git(repoPath, args);
  } catch {
    // ignore — best-effort cleanup
  }
}

export async function addWorktree(repoPath: string, worktreePath: string, branch: string, base: string): Promise<void> {
  // Make re-runs idempotent: drop any stale worktree/branch left by a prior attempt.
  await gitSafe(repoPath, ["worktree", "remove", "--force", worktreePath]);
  await gitSafe(repoPath, ["worktree", "prune"]);
  await gitSafe(repoPath, ["branch", "-D", branch]);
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
  // force-with-lease: branches are agent-generated per card, so a re-run that
  // recreated the branch should be able to update its remote counterpart.
  await git(worktreePath, ["push", "-u", "--force-with-lease", "origin", branch]);
}
