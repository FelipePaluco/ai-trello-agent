import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TrelloCard } from "./types/trello";

const MODULE_PROMPT_TEMPLATE_PATH = fileURLToPath(new URL("../prompt.md", import.meta.url));

export interface BuildPromptOptions {
  customPrompt?: string;
  promptTemplatePath?: string;
}

function promptTemplateCandidates(promptTemplatePath?: string): string[] {
  if (promptTemplatePath) return [promptTemplatePath];

  const cwdPrompt = join(process.cwd(), "prompt.md");
  return cwdPrompt === MODULE_PROMPT_TEMPLATE_PATH ? [cwdPrompt] : [cwdPrompt, MODULE_PROMPT_TEMPLATE_PATH];
}

async function readPromptTemplate(promptTemplatePath?: string): Promise<string> {
  const candidates = promptTemplateCandidates(promptTemplatePath);
  for (const candidate of candidates) {
    try {
      const prompt = (await readFile(candidate, "utf8")).trim();
      if (!prompt) throw new Error(`Prompt template is empty: ${candidate}`);
      return prompt;
    } catch (err: any) {
      if (err?.code !== "ENOENT") throw err;
    }
  }

  throw new Error(`Prompt template not found. Create prompt.md at ${candidates[0]}`);
}

function buildAttachedImagesSection(imagePaths: string[]): string {
  if (imagePaths.length === 0) return "";

  return [
    "## Attached Images",
    "Use the Read tool to inspect all attached images carefully before making changes.",
    "",
    imagePaths.map((p) => `- ${p}`).join("\n"),
  ].join("\n");
}

function buildCustomPromptSection(customPrompt?: string): string {
  const trimmed = customPrompt?.trim();
  if (!trimmed) return "";

  return ["## Custom User Prompt", trimmed].join("\n");
}

export async function buildPrompt(card: TrelloCard, imagePaths: string[], options: BuildPromptOptions = {}): Promise<string> {
  const promptTemplate = await readPromptTemplate(options.promptTemplatePath);
  return [
    promptTemplate,
    "",
    `# Trello Card`,
    `Title: ${card.name}`,
    "",
    "## Description",
    card.desc?.trim() || "(No description provided)",
    "",
    buildAttachedImagesSection(imagePaths),
    "",
    buildCustomPromptSection(options.customPrompt),
  ].filter((section) => section !== "").join("\n");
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
