import "dotenv/config";
import { Config } from "./types/config";
export type { Config } from "./types/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v.trim();
}

export function loadConfig(): Config {
  return {
    trelloKey: required("TRELLO_KEY"),
    trelloToken: required("TRELLO_TOKEN"),
    clientRepoPath: required("CLIENT_REPO_PATH"),
    baseBranch: process.env.BASE_BRANCH?.trim() || "main",
  };
}
