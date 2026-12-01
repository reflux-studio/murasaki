import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildContextualPrompt,
  DesignSystemService,
  DraftService,
  ensureSkillFrontmatter,
  extractExplicitSlashSkills,
  materializeProviderSkills,
  ProjectService,
} from "../src/index.js";

describe("Provider-Native Skill Injection (Multica Pattern)", () => {
  let homeDir = "";

  afterEach(async () => {
    if (homeDir) {
      await rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
      homeDir = "";
    }
  });

  it("materializes SKILL.md into provider-native workspace directories, keeps git status spotless via info/exclude, cleans up disabled skills, and parses explicit /skill-id invocations", async () => {
    homeDir = await mkdtemp(path.join(os.tmpdir(), "palladio-skill-inject-"));
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "sk-ds", name: "Skill DS" });
    await dsService.release("sk-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "sk-app", name: "Skill App", designSystemId: "sk-ds" });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("sk-app", { id: "req-sk", title: "Skill Injection" });

    // 1. Materialize into Claude Code native directory (.claude/skills/)
    const claudeResult = await materializeProviderSkills({
      workDir: draft.worktreePath,
      adapterId: "claude-code",
      skills: [
        {
          id: "design-page",
          description: "Build pages using design system",
          content: "# Design Page\nFollow llms.txt",
        },
        {
          id: "ds-author",
          description: "Extend design system",
          content: "---\nname: ds-author\ndescription: Extend DS\n---\n# DS Author",
        },
      ],
    });

    expect(claudeResult.writtenSkills).toHaveLength(2);
    const claudeSkillPath = path.join(
      draft.worktreePath,
      ".claude",
      "skills",
      "design-page",
      "SKILL.md",
    );
    expect(existsSync(claudeSkillPath)).toBe(true);
    const content = await readFile(claudeSkillPath, "utf8");
    expect(content).toContain("name: design-page");

    // Git working tree MUST remain completely clean via worktree info/exclude
    const gitStatus = await execa("git", ["status", "--short"], { cwd: draft.worktreePath });
    expect(gitStatus.stdout.trim()).toBe("");

    // 2. Disable `ds-author` -> old managed skill dir is removed automatically
    await materializeProviderSkills({
      workDir: draft.worktreePath,
      adapterId: "claude-code",
      skills: [
        {
          id: "design-page",
          description: "Build pages using design system",
          content: "# Design Page",
        },
      ],
    });
    expect(
      existsSync(path.join(draft.worktreePath, ".claude", "skills", "ds-author", "SKILL.md")),
    ).toBe(false);
    expect(existsSync(claudeSkillPath)).toBe(true);

    // 3. Switch to Codex -> materializes to .agents/skills/ AND isolated CODEX_HOME/skills/
    const codexHome = path.join(homeDir, "runtime", "codex-home", "sk-app--req-sk");
    const codexResult = await materializeProviderSkills({
      workDir: draft.worktreePath,
      adapterId: "codex",
      codexHomeDir: codexHome,
      skills: [
        {
          id: "design-page",
          description: "Build pages",
          content: "# Design Page",
        },
      ],
    });
    expect(codexResult.extraEnv.CODEX_HOME).toBe(codexHome);
    expect(
      existsSync(path.join(draft.worktreePath, ".agents", "skills", "design-page", "SKILL.md")),
    ).toBe(true);
    expect(existsSync(path.join(codexHome, "skills", "design-page", "SKILL.md"))).toBe(true);
    expect(existsSync(claudeSkillPath)).toBe(false);

    // 4. Frontmatter helper & explicit `/skill-id` prompt extraction
    expect(ensureSkillFrontmatter("# Body", "audit", "Run audit")).toMatch(/^---\nname: audit\n/);
    expect(
      extractExplicitSlashSkills("Please run /design-page and /unknown-skill", [
        "design-page",
        "ds-author",
      ]),
    ).toEqual(["design-page"]);

    const prompt = buildContextualPrompt("Build customer list with /design-page", {
      projectId: "sk-app",
      draftId: "req-sk",
      skillHints: [{ id: "design-page", summary: "1-to-N page design" }],
    });
    expect(prompt.text).toContain("Explicitly selected skills");
    expect(prompt.text).toContain("- design-page");
  });
});
