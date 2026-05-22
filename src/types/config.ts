export interface Config {
  trelloKey: string;
  trelloToken: string;
  clientRepoPath: string;
  baseBranch: string;
  claude: ClaudeRoutingConfig;
}

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

export type TaskComplexity = "simple" | "medium" | "complex";

export interface ClaudeModelProfile {
  model: string;
  effort: ClaudeEffort;
}

export interface ClaudeRoutingConfig {
  classify: ClaudeModelProfile;
  simple: ClaudeModelProfile;
  medium: ClaudeModelProfile;
  complex: ClaudeModelProfile;
  fallbackModel?: string;
  maxBudgetUsd?: string;
  classifyDescriptionChars: number;
}
