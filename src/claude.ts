import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TrelloCard } from "./types/trello";
import type { ClaudeEffort, ClaudeModelProfile, ClaudeRoutingConfig, TaskComplexity } from "./types/config";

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

export interface ClaudeRunOptions {
  model?: string;
  effort?: ClaudeEffort;
  fallbackModel?: string;
  maxBudgetUsd?: string;
  disableTools?: boolean;
  noSessionPersistence?: boolean;
  outputFormat?: "text" | "json" | "stream-json";
  verbose?: boolean;
}

function buildClaudeArgs(prompt: string, permissionMode: PermissionMode, options: ClaudeRunOptions): string[] {
  const args = ["-p", prompt, "--permission-mode", permissionMode];
  if (options.model) args.push("--model", options.model);
  if (options.effort) args.push("--effort", options.effort);
  if (options.fallbackModel && options.fallbackModel !== options.model) {
    args.push("--fallback-model", options.fallbackModel);
  }
  if (options.maxBudgetUsd) args.push("--max-budget-usd", options.maxBudgetUsd);
  if (options.disableTools) args.push("--tools", "");
  if (options.noSessionPersistence) args.push("--no-session-persistence");
  if (options.outputFormat) args.push("--output-format", options.outputFormat);
  if (options.verbose) args.push("--verbose");
  return args;
}

function runHeader(label: string, cwd: string, options: ClaudeRunOptions): string {
  const lines = [
    `# ${label} @ ${new Date().toISOString()}`,
    `# cwd: ${cwd}`,
    `# model: ${options.model ?? "(claude default)"}`,
    `# effort: ${options.effort ?? "(claude default)"}`,
  ];
  if (options.fallbackModel) lines.push(`# fallback model: ${options.fallbackModel}`);
  if (options.maxBudgetUsd) lines.push(`# max budget usd: ${options.maxBudgetUsd}`);
  if (options.disableTools) lines.push("# tools: disabled");
  if (options.outputFormat) lines.push(`# output format: ${options.outputFormat}`);
  if (options.verbose) lines.push("# verbose: true");
  return `${lines.join("\n")}\n\n`;
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}... [truncated ${text.length - maxLength} chars]`;
}

function compactValue(value: unknown, maxLength = 1000): string {
  if (value === undefined || value === null) return "";
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return truncate(text.replace(/\s+/g, " ").trim(), maxLength);
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "text" in item) return String((item as { text?: unknown }).text ?? "");
        return compactValue(item);
      })
      .filter(Boolean)
      .join("\n");
  }
  return compactValue(content);
}

function formatBlock(label: string, text: unknown, maxLength = 4000): string | undefined {
  const body = truncate(contentText(text).trim(), maxLength);
  if (!body) return undefined;
  return `[${label}]\n${body}`;
}

function summarizeToolInput(name: string, input: any): string {
  if (!input || typeof input !== "object") return compactValue(input);

  if (typeof input.description === "string" && input.description.trim()) {
    return compactValue(input.description, 500);
  }

  if (typeof input.command === "string") return compactValue(input.command, 1000);

  const path = input.file_path ?? input.path ?? input.notebook_path;
  if (path) return String(path);

  if (typeof input.pattern === "string") {
    return compactValue(`${input.pattern}${input.output_mode ? ` (${input.output_mode})` : ""}`, 500);
  }

  return compactValue(input, 1000);
}

function formatClaudeContentItem(item: any): string | undefined {
  if (!item || typeof item !== "object") return undefined;

  if (item.type === "text") return formatBlock("assistant", item.text);
  if (item.type === "thinking") return formatBlock("thinking", item.thinking);

  if (item.type === "tool_use") {
    const name = String(item.name ?? "tool");
    const summary = summarizeToolInput(name, item.input);
    return `[tool] ${name}${summary ? `: ${summary}` : ""}`;
  }

  if (item.type === "tool_result") {
    const result = formatBlock("tool result", item.content, 2500);
    return result ?? `[tool result] ${item.tool_use_id ?? ""}`.trim();
  }

  return undefined;
}

function formatClaudeMessageContent(message: any): string | undefined {
  const content = message?.content;
  if (!Array.isArray(content)) return undefined;

  const formatted = content
    .map(formatClaudeContentItem)
    .filter((line): line is string => Boolean(line));
  return formatted.length > 0 ? formatted.join("\n") : undefined;
}

function formatClaudeResultEvent(event: any): string {
  const parts = [
    "[result]",
    event.subtype ? String(event.subtype) : undefined,
    event.is_error ? "error" : "ok",
    typeof event.duration_ms === "number" ? `${event.duration_ms}ms` : undefined,
    typeof event.total_cost_usd === "number" ? `$${event.total_cost_usd.toFixed(4)}` : undefined,
  ].filter(Boolean);

  const errors = Array.isArray(event.errors) && event.errors.length > 0
    ? `\n${event.errors.map((err: unknown) => `- ${compactValue(err, 1000)}`).join("\n")}`
    : "";
  return `${parts.join(" ")}${errors}`;
}

export function formatClaudeStreamLine(rawLine: string): string | undefined {
  const trimmed = rawLine.trim();
  if (!trimmed) return undefined;

  let event: any;
  try {
    event = JSON.parse(trimmed);
  } catch {
    return trimmed;
  }

  if (event.type === "assistant" || event.type === "user") {
    return formatClaudeMessageContent(event.message);
  }

  if (event.type === "result") return formatClaudeResultEvent(event);

  if (event.type === "system") {
    if (event.subtype === "hook_started") return undefined;
    if (event.subtype === "hook_response" && (!event.outcome || event.outcome === "success")) return undefined;
    if (event.subtype === "init") {
      return `[system] session ${event.session_id ?? "unknown"} initialized (${event.model ?? "unknown model"})`;
    }
    return `[system] ${event.subtype ?? "event"} ${compactValue(event, 1000)}`.trim();
  }

  return `[${event.type ?? "event"}] ${compactValue(event, 1000)}`.trim();
}

async function runClaudePrint(
  cwd: string,
  prompt: string,
  permissionMode: PermissionMode,
  options: ClaudeRunOptions = {},
  logFile?: string,
  headerLabel = "claude run"
): Promise<ClaudeResult> {
  if (logFile) await mkdir(dirname(logFile), { recursive: true });
  const out = logFile ? createWriteStream(logFile, { flags: "w" }) : undefined;
  if (logFile) {
    out?.write(runHeader(headerLabel, cwd, options));
  }

  return new Promise<ClaudeResult>((resolve) => {
    const child = spawn("claude", buildClaudeArgs(prompt, permissionMode, options), {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let output = "";
    let streamJsonBuffer = "";
    let settled = false;
    const useStreamLog = options.outputFormat === "stream-json";

    const writeOutput = (text: string) => {
      output += text;
      out?.write(text);
    };

    const writeStreamLine = (rawLine: string) => {
      const formatted = formatClaudeStreamLine(rawLine);
      if (formatted) writeOutput(`${formatted}\n\n`);
    };

    const flushStreamJsonBuffer = () => {
      if (streamJsonBuffer.trim()) writeStreamLine(streamJsonBuffer);
      streamJsonBuffer = "";
    };

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      if (useStreamLog) flushStreamJsonBuffer();
      out?.end(`\n# exit code: ${exitCode}\n`);
      resolve({ exitCode, stdout, stderr, output });
    };

    child.stdout?.on("data", (d: Buffer) => {
      const s = d.toString();
      stdout += s;
      if (!useStreamLog) {
        writeOutput(s);
        return;
      }

      streamJsonBuffer += s;
      let newlineIndex: number;
      while ((newlineIndex = streamJsonBuffer.indexOf("\n")) >= 0) {
        const rawLine = streamJsonBuffer.slice(0, newlineIndex);
        streamJsonBuffer = streamJsonBuffer.slice(newlineIndex + 1);
        writeStreamLine(rawLine);
      }
    });
    child.stderr?.on("data", (d: Buffer) => {
      const s = d.toString();
      stderr += s;
      writeOutput(s);
    });
    child.on("error", (err) => {
      const s = `\n[spawn error] ${err.message}\n`;
      stderr += s;
      writeOutput(s);
      finish(1);
    });
    child.on("close", (code) => {
      finish(code ?? 0);
    });
  });
}

// Runs claude -p, streaming its stdout/stderr live into `logFile` as it goes
// (so it can be tailed) while also capturing them in memory for the result.
export async function runClaude(
  worktreePath: string,
  prompt: string,
  logFile: string,
  options: ClaudeRunOptions = {}
): Promise<ClaudeResult> {
  return runClaudePrint(
    worktreePath,
    prompt,
    "acceptEdits",
    { outputFormat: "stream-json", verbose: true, ...options },
    logFile,
    "claude run"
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

export const TASK_COMPLEXITIES = ["simple", "medium", "complex"] as const;

export interface Classification {
  type: CommitType;
  subject: string;
  complexity: TaskComplexity;
}

// Extracts the first JSON object from the classifier output and normalizes it.
// Unknown type falls back to "fix"; unknown complexity falls back to "medium".
export function parseClassification(raw: string): Classification {
  const fallback: Classification = { type: "fix", subject: "", complexity: "medium" };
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

  const rawComplexity = String(data?.complexity ?? "").trim().toLowerCase();
  const complexity = (TASK_COMPLEXITIES as readonly string[]).includes(rawComplexity)
    ? (rawComplexity as TaskComplexity)
    : "medium";

  return { type, subject, complexity };
}

function compactText(value: string | undefined, maxChars: number): string {
  const compacted = value?.trim().replace(/\s+/g, " ") || "(no description)";
  if (compacted.length <= maxChars) return compacted;
  return `${compacted.slice(0, maxChars).trimEnd()}...`;
}

const CLASSIFY_PROMPT = (card: TrelloCard, maxDescriptionChars: number): string =>
  [
    "Classify this Trello card for a coding agent. Reply ONLY with one JSON line:",
    `{"type":"...","subject":"...","complexity":"simple|medium|complex"}`,
    `type must be one of: ${COMMIT_TYPES.join(", ")}.`,
    "subject: short imperative English, lowercase, no trailing period, max 60 chars.",
    "complexity: simple=obvious/local/docs/small UI; medium=normal bug/feature/several files/images; complex=vague/risky/multi-system/rendering/protocol.",
    "Prefer the cheapest valid complexity; use medium when unsure.",
    "",
    `Title: ${card.name}`,
    `Images: ${card.attachments.filter((a) => a.isImage).length}`,
    `Description: ${compactText(card.desc, maxDescriptionChars)}`,
  ].join("\n");

// Runs a short claude -p to classify the card. Never throws: on failure it
// returns a medium "fix" fallback and the caller falls back to the title.
export async function classifyCard(
  card: TrelloCard,
  cwd: string,
  routing: ClaudeRoutingConfig,
  logFile?: string
): Promise<Classification> {
  try {
    const result = await runClaudePrint(
      cwd,
      CLASSIFY_PROMPT(card, routing.classifyDescriptionChars),
      "plan",
      {
        ...routing.classify,
        fallbackModel: routing.fallbackModel,
        maxBudgetUsd: routing.maxBudgetUsd,
        disableTools: true,
        noSessionPersistence: true,
      },
      logFile,
      "classify run"
    );
    return result.exitCode === 0 ? parseClassification(result.stdout) : { type: "fix", subject: "", complexity: "medium" };
  } catch {
    return { type: "fix", subject: "", complexity: "medium" };
  }
}

export function fixProfileForComplexity(routing: ClaudeRoutingConfig, complexity: TaskComplexity): ClaudeModelProfile {
  return routing[complexity];
}

export function describeClaudeProfile(profile: ClaudeModelProfile): string {
  return `${profile.model} (effort ${profile.effort})`;
}
