import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { TrelloCard } from "./types/trello";

export function buildPrompt(card: TrelloCard, imagePaths: string[]): string {
  const imgs = imagePaths.length
    ? `

## Attached Images
Use the Read tool to inspect all attached images carefully before making changes.

${imagePaths.map((p) => `- ${p}`).join("\n")}`
    : "";

  return [
    "You are working inside the OTClient (IglaOTC) highly based on OTClient from Mehah repository.",
    "Your task is to investigate, understand, and fix the issue described below.",
    "",
    "## Core Rules",
    "- Follow every rule and convention defined inside CLAUDE.md of the project directory.",
    "- NEVER run build, compile, package, or deployment commands.",
    "- NEVER introduce unnecessary refactors.",
    "- Preserve existing coding style, architecture, naming conventions, and UI patterns.",
    "- Prefer minimal, safe, production-ready changes.",
    "- Avoid breaking compatibility with existing modules and systems.",
    "- If the issue is related to UI/UX, carefully inspect similar existing implementations before modifying code.",
    "- If the issue involves MiniWindows, panels, layouts, or OTUI behavior, inspect both Lua and OTUI definitions and how related code does and behaves.",
    "- Always trace the full execution flow before applying changes.",
    "- Do not remove existing behavior unless explicitly required by the task.",
    "",
    "## Investigation Process",
    "1. Read and understand the Trello card completely.",
    "2. Inspect all relevant files, modules, and dependencies.",
    "3. Identify the root cause of the issue.",
    "4. Verify mentally that the fix does not introduce regressions.",
    "5. Keep changes isolated and focused on the described problem.",
    "",
    "## Expected Output",
    "- Leave all modified files ready for commit.",
    "- Do NOT commit the changes yourself.",
    `# Trello Card`,
    `Title: ${card.name}`,
    "",
    "## Description",
    card.desc?.trim() || "(No description provided)",
    imgs,
    "",
    "## Additional Guidance",
    "- OTClient code may involve Lua, OTUI, C++, rendering behavior, input systems, networking, or game interface modules.",
    "- Be careful with UI resizing logic, anchoring, layout propagation, panel fitting, and persistence systems.",
    "- When changing UI behavior, inspect how other windows/modules handle similar behavior.",
    "- Prefer consistency with existing OTClient patterns over inventing new abstractions unless is EXTREMELY required due previous analysis.",
  ].join("\n");
}

export interface ClaudeResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  output: string;
}

type PermissionMode = "acceptEdits" | "plan";

async function runClaudePrint(
  cwd: string,
  prompt: string,
  permissionMode: PermissionMode,
  logFile?: string,
  header?: string
): Promise<ClaudeResult> {
  if (logFile) await mkdir(dirname(logFile), { recursive: true });
  const out = logFile ? createWriteStream(logFile, { flags: "w" }) : undefined;
  if (logFile) {
    out?.write(header ?? `# claude run @ ${new Date().toISOString()}\n# cwd: ${cwd}\n\n`);
  }

  return new Promise<ClaudeResult>((resolve) => {
    const child = spawn("claude", ["-p", prompt, "--permission-mode", permissionMode], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let output = "";
    let settled = false;

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      out?.end(`\n# exit code: ${exitCode}\n`);
      resolve({ exitCode, stdout, stderr, output });
    };

    child.stdout?.on("data", (d: Buffer) => {
      const s = d.toString();
      stdout += s;
      output += s;
      out?.write(s);
    });
    child.stderr?.on("data", (d: Buffer) => {
      const s = d.toString();
      stderr += s;
      output += s;
      out?.write(s);
    });
    child.on("error", (err) => {
      const s = `\n[spawn error] ${err.message}\n`;
      stderr += s;
      output += s;
      out?.write(s);
      finish(1);
    });
    child.on("close", (code) => {
      finish(code ?? 0);
    });
  });
}

// Runs claude -p, streaming its stdout/stderr live into `logFile` as it goes
// (so it can be tailed) while also capturing them in memory for the result.
export async function runClaude(worktreePath: string, prompt: string, logFile: string): Promise<ClaudeResult> {
  return runClaudePrint(
    worktreePath,
    prompt,
    "acceptEdits",
    logFile,
    `# claude run @ ${new Date().toISOString()}\n# cwd: ${worktreePath}\n\n`
  );
}

export function summarizeClaudeFailure(result: ClaudeResult, maxLength = 500): string {
  const combined = (result.output || [result.stderr, result.stdout].filter(Boolean).join("\n")).trim();
  if (!combined) return "(no output)";

  const lines = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const withoutStdinWarning = lines.filter((line) => !line.startsWith("Warning: no stdin data received"));
  const usefulLines = withoutStdinWarning.length > 0 ? withoutStdinWarning : lines;
  return usefulLines.join("\n").slice(0, maxLength);
}

// Accepted Conventional Commits types. Anything else falls back to "fix".
export const COMMIT_TYPES = [
  "feat",
  "fix",
  "chore",
  "build",
  "deps",
  "docs",
  "refactor",
  "perf",
  "test",
  "style",
  "ci",
  "revert",
] as const;

export type CommitType = (typeof COMMIT_TYPES)[number];

export interface Classification {
  type: CommitType;
  subject: string;
}

// Extracts the first JSON object from the classifier output and normalizes it.
// Unknown type falls back to "fix"; subject is lowercased without a trailing period.
export function parseClassification(raw: string): Classification {
  const fallback: Classification = { type: "fix", subject: "" };
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return fallback;

  let data: any;
  try {
    data = JSON.parse(match[0]);
  } catch {
    return fallback;
  }

  const rawType = String(data?.type ?? "").trim().toLowerCase();
  const type = (COMMIT_TYPES as readonly string[]).includes(rawType)
    ? (rawType as CommitType)
    : "fix";

  const subject = String(data?.subject ?? "")
    .trim()
    .replace(/[.\s]+$/, "")
    .slice(0, 60)
    .toLowerCase();

  return { type, subject };
}

const CLASSIFY_PROMPT = (card: TrelloCard): string =>
  [
    "Classify the card below into a Conventional Commits type.",
    `Reply with ONLY a single JSON line, no extra text, in the format: {"type":"...","subject":"..."}`,
    `type must be one of: ${COMMIT_TYPES.join(", ")}.`,
    "subject: short imperative description in English, lowercase, no trailing period, max 60 chars.",
    "",
    `Title: ${card.name}`,
    `Description: ${card.desc?.trim() || "(no description)"}`,
  ].join("\n");

// Runs a short claude -p to classify the card. Never throws: on failure it
// returns { type: "fix", subject: "" } and the caller falls back to the title.
export async function classifyCard(card: TrelloCard, cwd: string, logFile?: string): Promise<Classification> {
  try {
    const result = await runClaudePrint(
      cwd,
      CLASSIFY_PROMPT(card),
      "plan",
      logFile,
      `# classify run @ ${new Date().toISOString()}\n# cwd: ${cwd}\n\n`
    );
    return result.exitCode === 0 ? parseClassification(result.stdout) : { type: "fix", subject: "" };
  } catch {
    return { type: "fix", subject: "" };
  }
}
