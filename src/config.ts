import "dotenv/config";
import type { Config, ClaudeEffort } from "./types/config";
export type { Config } from "./types/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v.trim();
}

function optional(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value || fallback;
}

const EFFORTS: readonly ClaudeEffort[] = ["low", "medium", "high", "xhigh", "max"];

function effort(name: string, fallback: ClaudeEffort): ClaudeEffort {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if ((EFFORTS as readonly string[]).includes(value)) return value as ClaudeEffort;
  throw new Error(`Invalid ${name}: ${value}. Expected one of: ${EFFORTS.join(", ")}`);
}

function optionalPositiveInt(name: string, fallback: number): number {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: ${value}. Expected a positive integer.`);
  }
  return parsed;
}

function optionalPositiveDecimal(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: ${value}. Expected a positive number.`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    trelloKey: required("TRELLO_KEY"),
    trelloToken: required("TRELLO_TOKEN"),
    clientRepoPath: required("CLIENT_REPO_PATH"),
    baseBranch: process.env.BASE_BRANCH?.trim() || "main",
    claude: {
      classify: {
        model: optional("CLAUDE_CLASSIFY_MODEL", "haiku"),
        effort: effort("CLAUDE_CLASSIFY_EFFORT", "low"),
      },
      simple: {
        model: optional("CLAUDE_SIMPLE_MODEL", "haiku"),
        effort: effort("CLAUDE_SIMPLE_EFFORT", "low"),
      },
      medium: {
        model: optional("CLAUDE_MEDIUM_MODEL", "sonnet"),
        effort: effort("CLAUDE_MEDIUM_EFFORT", "medium"),
      },
      complex: {
        model: optional("CLAUDE_COMPLEX_MODEL", "sonnet"),
        effort: effort("CLAUDE_COMPLEX_EFFORT", "medium"),
      },
      fallbackModel: process.env.CLAUDE_FALLBACK_MODEL?.trim() || undefined,
      maxBudgetUsd: optionalPositiveDecimal("CLAUDE_MAX_BUDGET_USD"),
      classifyDescriptionChars: optionalPositiveInt("CLAUDE_CLASSIFY_DESC_CHARS", 1200),
    },
  };
}
