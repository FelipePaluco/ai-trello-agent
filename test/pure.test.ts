import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { extractCardId, slugify } from "../src/trello.js";
import { buildPrompt, parseClassification, summarizeClaudeFailure } from "../src/claude.js";

describe("extractCardId", () => {
  it("extracts short id from URL", () => {
    expect(extractCardId("https://trello.com/c/AbC123xy/42-title")).toBe("AbC123xy");
  });
  it("accepts a bare id", () => {
    expect(extractCardId("AbC123xy")).toBe("AbC123xy");
  });
  it("accepts a 24-hex long id", () => {
    const long = "5f2e1a9b3c4d5e6f70819203";
    expect(extractCardId(long)).toBe(long);
  });
});

describe("slugify", () => {
  it("converts title to ascii kebab-case", () => {
    expect(slugify("Café Über Façade!")).toBe("cafe-uber-facade");
  });
  it("truncates to 50 chars", () => {
    expect(slugify("a".repeat(80)).length).toBeLessThanOrEqual(50);
  });
  it("falls back when empty", () => {
    expect(slugify("!!!")).toBe("card");
  });
});

describe("parseClassification", () => {
  it("parses clean json", () => {
    expect(parseClassification('{"type":"feat","subject":"Add button"}')).toEqual({
      type: "feat",
      subject: "add button",
    });
  });
  it("extracts json surrounded by text", () => {
    const raw = 'Sure!\n{"type":"chore","subject":"clean up logs."}\ndone';
    expect(parseClassification(raw)).toEqual({ type: "chore", subject: "clean up logs" });
  });
  it("invalid type falls back to fix", () => {
    expect(parseClassification('{"type":"bugfix","subject":"fix x"}').type).toBe("fix");
  });
  it("no json falls back to empty fix", () => {
    expect(parseClassification("no json here")).toEqual({ type: "fix", subject: "" });
  });
});

describe("summarizeClaudeFailure", () => {
  it("prefers useful combined output over the stdin warning", () => {
    expect(
      summarizeClaudeFailure({
        exitCode: 1,
        stdout: "You've hit your session limit resets 8pm\n",
        stderr: "Warning: no stdin data received in 3s, proceeding without it.\n",
        output: "Warning: no stdin data received in 3s, proceeding without it.\nYou've hit your session limit resets 8pm\n",
      })
    ).toBe("You've hit your session limit resets 8pm");
  });

  it("keeps the stdin warning when it is the only output", () => {
    expect(
      summarizeClaudeFailure({
        exitCode: 1,
        stdout: "",
        stderr: "Warning: no stdin data received in 3s, proceeding without it.\n",
        output: "",
      })
    ).toBe("Warning: no stdin data received in 3s, proceeding without it.");
  });
});

describe("buildPrompt", () => {
  it("reads the prompt template and appends custom prompt text", async () => {
    const dir = await mkdtemp(join(tmpdir(), "trello-agent-test-"));
    try {
      const promptTemplatePath = join(dir, "prompt.md");
      await writeFile(promptTemplatePath, "Base template instructions\n", "utf8");

      const prompt = await buildPrompt(
        {
          id: "card-id",
          name: "Broken rarity frame",
          desc: "The rarity border is missing.",
          url: "https://trello.com/c/card-id",
          attachments: [],
        },
        ["C:\\tmp\\image.png"],
        { customPrompt: "Inspect rarity rendering first.", promptTemplatePath }
      );

      expect(prompt).toContain("Base template instructions");
      expect(prompt).toContain("Title: Broken rarity frame");
      expect(prompt).toContain("The rarity border is missing.");
      expect(prompt).toContain("C:\\tmp\\image.png");
      expect(prompt).toContain("## Custom User Prompt\nInspect rarity rendering first.");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
