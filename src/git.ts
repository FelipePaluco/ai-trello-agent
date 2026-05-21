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
