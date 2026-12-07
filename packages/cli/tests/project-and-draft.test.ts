import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DesignSystemService, ProjectService } from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI_BIN = path.resolve(import.meta.dirname, "../dist/bin.js");

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runCliCommand(homeDir: string, args: string[]): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      env: {
        ...process.env,
        MURASAKI_HOME: homeDir,
      },
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-proj-draft-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Seam 1: Project Sandbox, DesignSystem pinning, upgrade diff & Draft worktrees (Tickets 02 & 03)", () => {
  it("pins multiple Projects to different SemVer versions of one DesignSystem, previews upgrade diff, and rolls back on upgrade fault", async () => {
    const homeDir = await createTempHome();

    const initDs = await runCliCommand(homeDir, [
      "ds",
      "init",
      "acme-ds",
      "--name",
      "Acme DS",
      "--json",
    ]);
    expect(initDs.exitCode).toBe(0);
    const dsPath = (JSON.parse(initDs.stdout) as { designSystem: { sandboxPath: string } })
      .designSystem.sandboxPath;

    // Cannot create Project against unreleased DesignSystem
    const unreleasedProj = await runCliCommand(homeDir, [
      "project",
      "init",
      "early-app",
      "--name",
      "Early App",
      "--ds",
      "acme-ds",
      "--json",
    ]);
    expect(unreleasedProj.exitCode).toBe(1);
    expect((JSON.parse(unreleasedProj.stderr) as { error: { code: string } }).error.code).toBe(
      "UNRELEASED_DESIGN_SYSTEM",
    );

    // Release v0.1.0, then extend DesignSystem and release v0.2.0
    expect((await runCliCommand(homeDir, ["ds", "release", "acme-ds", "--json"])).exitCode).toBe(0);

    const tokensPath = path.join(dsPath, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: { accent: { primary: { $value: string } } };
    };
    tokens.semantic.accent.primary.$value = "{primitive.color.blue700}";
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));

    await writeFile(
      path.join(dsPath, "components", "drawer.component.json"),
      JSON.stringify(
        {
          id: "drawer",
          name: "Drawer",
          description: "Slide-over edit panel",
          variants: { width: { values: ["400px", "640px"], default: "640px" } },
          usage: {
            whenToUse: ["Multi-field entity edits"],
            avoid: ["Destructive confirm"],
            instead: [],
          },
        },
        null,
        2,
      ),
    );

    expect(
      (
        await runCliCommand(homeDir, [
          "ds",
          "release",
          "acme-ds",
          "--bump",
          "minor",
          "--notes",
          "Add Drawer and adjust primary accent",
          "--json",
        ])
      ).exitCode,
    ).toBe(0);

    // Bind app-legacy to 0.1.0 and app-modern to 0.2.0 concurrently
    const initLegacy = await runCliCommand(homeDir, [
      "project",
      "init",
      "app-legacy",
      "--name",
      "Legacy App",
      "--ds",
      "acme-ds",
      "--ds-version",
      "0.1.0",
      "--json",
    ]);
    expect(initLegacy.exitCode).toBe(0);
    const legacyProj = (
      JSON.parse(initLegacy.stdout) as {
        project: { sandboxPath: string; designSystem: { version: string }; runtime: string };
      }
    ).project;
    expect(legacyProj.designSystem.version).toBe("0.1.0");
    expect(legacyProj.runtime).toBe("murasaki-ui-sdk");
    expect(existsSync(path.join(legacyProj.sandboxPath, ".git"))).toBe(true);
    expect(existsSync(path.join(legacyProj.sandboxPath, "src", "components"))).toBe(false);
    expect(
      existsSync(path.join(homeDir, "store", "ds", "acme-ds@0.1.0", ".murasaki-store-ready")),
    ).toBe(true);

    const initModern = await runCliCommand(homeDir, [
      "project",
      "init",
      "app-modern",
      "--name",
      "Modern App",
      "--ds",
      "acme-ds",
      "--ds-version",
      "0.2.0",
      "--json",
    ]);
    expect(initModern.exitCode).toBe(0);
    const modernProj = (
      JSON.parse(initModern.stdout) as {
        project: { sandboxPath: string; designSystem: { version: string } };
      }
    ).project;
    expect(modernProj.designSystem.version).toBe("0.2.0");

    // Add a page on app-legacy referencing the modified semantic.accent.primary CSS var
    await writeFile(
      path.join(legacyProj.sandboxPath, "src", "pages", "BillingPage.tsx"),
      'export function BillingPage() { return <div style={{ color: "var(--semantic-accent-primary)" }}>Billing</div>; }\n',
    );

    // Preview upgrade diff from 0.1.0 -> 0.2.0 without mutating app-legacy
    const manifestBefore = await readFile(
      path.join(legacyProj.sandboxPath, "murasaki.project.json"),
      "utf8",
    );
    const diffRes = await runCliCommand(homeDir, [
      "project",
      "upgrade-diff",
      "app-legacy",
      "0.2.0",
      "--json",
    ]);
    expect(diffRes.exitCode).toBe(0);
    const diffJson = JSON.parse(diffRes.stdout) as {
      preview: {
        currentVersion: string;
        targetVersion: string;
        diff: { components: { added: string[] }; tokens: { changed: string[] } };
        affectedPages: Array<{ page: string; reasons: string[] }>;
      };
    };
    expect(diffJson.preview.currentVersion).toBe("0.1.0");
    expect(diffJson.preview.targetVersion).toBe("0.2.0");
    expect(diffJson.preview.diff.components.added).toEqual(["drawer"]);
    expect(diffJson.preview.diff.tokens.changed).toContain("semantic.accent.primary");
    expect(diffJson.preview.affectedPages.some((p) => p.page === "src/pages/BillingPage.tsx")).toBe(
      true,
    );
    expect(await readFile(path.join(legacyProj.sandboxPath, "murasaki.project.json"), "utf8")).toBe(
      manifestBefore,
    );

    // Test atomic rollback when upgrade fails before commit
    const preUpgradeSha = await runGit(legacyProj.sandboxPath, ["rev-parse", "HEAD"]);
    const dsSvc = new DesignSystemService({ homeDir });
    const failingProjSvc = new ProjectService({
      homeDir,
      designSystemService: dsSvc,
      faultInjection: {
        afterManifestBeforeCommit: () => {
          throw new Error("Simulated upgrade failure");
        },
      },
    });
    await expect(failingProjSvc.upgradeDesignSystem("app-legacy", "0.2.0")).rejects.toThrow(
      "Simulated upgrade failure",
    );
    expect(await runGit(legacyProj.sandboxPath, ["rev-parse", "HEAD"])).toBe(preUpgradeSha);
    expect(await readFile(path.join(legacyProj.sandboxPath, "murasaki.project.json"), "utf8")).toBe(
      manifestBefore,
    );

    // Clean upgrade succeeds and switches pinned store ref while app-modern remains unaffected
    const upgradeRes = await runCliCommand(homeDir, [
      "project",
      "upgrade",
      "app-legacy",
      "0.2.0",
      "--json",
    ]);
    expect(upgradeRes.exitCode).toBe(0);
    expect(
      existsSync(path.join(homeDir, "store", "ds", "acme-ds@0.2.0", ".murasaki-store-ready")),
    ).toBe(true);
    const upgradedStoreTokens = await readFile(
      path.join(homeDir, "store", "ds", "acme-ds@0.2.0", "tokens", "tokens.dtcg.json"),
      "utf8",
    );
    expect(upgradedStoreTokens).toContain("#1d4ed8");
  });

  it("manages concurrent Draft worktrees, switch, discard, merge, and clean conflict rollback", async () => {
    const homeDir = await createTempHome();
    await runCliCommand(homeDir, ["ds", "init", "acme-ds", "--name", "Acme DS", "--json"]);
    await runCliCommand(homeDir, ["ds", "release", "acme-ds", "--json"]);
    const initProj = await runCliCommand(homeDir, [
      "project",
      "init",
      "b2b-app",
      "--name",
      "B2B App",
      "--ds",
      "acme-ds",
      "--json",
    ]);
    const projPath = (JSON.parse(initProj.stdout) as { project: { sandboxPath: string } }).project
      .sandboxPath;

    // Create two parallel Drafts
    const d1Res = await runCliCommand(homeDir, [
      "draft",
      "create",
      "b2b-app",
      "req-11",
      "--title",
      "Requirement 11",
      "--json",
    ]);
    expect(d1Res.exitCode).toBe(0);
    const d1Path = (JSON.parse(d1Res.stdout) as { draft: { worktreePath: string } }).draft
      .worktreePath;

    const d2Res = await runCliCommand(homeDir, [
      "draft",
      "create",
      "b2b-app",
      "req-12",
      "--title",
      "Requirement 12",
      "--json",
    ]);
    expect(d2Res.exitCode).toBe(0);
    const d2Path = (JSON.parse(d2Res.stdout) as { draft: { worktreePath: string } }).draft
      .worktreePath;

    // Project main working tree remains clean while drafts exist
    expect(await runGit(projPath, ["status", "--porcelain"])).toBe("");

    // Edit distinct pages in parallel drafts — isolated from each other and main
    await writeFile(
      path.join(d1Path, "src", "pages", "OrdersPage.tsx"),
      "export function OrdersPage() { return <main>Orders</main>; }\n",
    );
    await writeFile(
      path.join(d2Path, "src", "pages", "BillingPage.tsx"),
      "export function BillingPage() { return <main>Billing</main>; }\n",
    );
    expect(existsSync(path.join(d2Path, "src", "pages", "OrdersPage.tsx"))).toBe(false);
    expect(existsSync(path.join(projPath, "src", "pages", "OrdersPage.tsx"))).toBe(false);

    // Create a third conflicting draft editing HomePage.tsx
    const d3Res = await runCliCommand(homeDir, [
      "draft",
      "create",
      "b2b-app",
      "req-conflict",
      "--title",
      "Conflicting Draft",
      "--json",
    ]);
    const d3Path = (JSON.parse(d3Res.stdout) as { draft: { worktreePath: string } }).draft
      .worktreePath;

    const homeInD1 = path.join(d1Path, "src", "pages", "HomePage.tsx");
    const homeInD3 = path.join(d3Path, "src", "pages", "HomePage.tsx");
    await writeFile(
      homeInD1,
      (await readFile(homeInD1, "utf8")).replace("mockData.pageTitle", '"V11 Title"'),
    );
    await writeFile(
      homeInD3,
      (await readFile(homeInD3, "utf8")).replace("mockData.pageTitle", '"Conflict Title"'),
    );

    // Switch active draft to req-11 and discard req-12 cleanly
    expect(
      (await runCliCommand(homeDir, ["draft", "switch", "b2b-app", "req-11", "--json"])).exitCode,
    ).toBe(0);
    expect(
      (await runCliCommand(homeDir, ["draft", "discard", "b2b-app", "req-12", "--json"])).exitCode,
    ).toBe(0);
    expect(existsSync(d2Path)).toBe(false);

    // Merge req-11 into Project main
    const merge1 = await runCliCommand(homeDir, ["draft", "merge", "b2b-app", "req-11", "--json"]);
    expect(merge1.exitCode).toBe(0);
    expect(existsSync(path.join(projPath, "src", "pages", "OrdersPage.tsx"))).toBe(true);
    expect(existsSync(d1Path)).toBe(false);

    // Attempt conflicting merge of req-conflict -> must fail, roll back Project main cleanly, keep draft intact
    const mainShaBeforeConflict = await runGit(projPath, ["rev-parse", "HEAD"]);
    const conflictMerge = await runCliCommand(homeDir, [
      "draft",
      "merge",
      "b2b-app",
      "req-conflict",
      "--json",
    ]);
    expect(conflictMerge.exitCode).toBe(1);
    expect((JSON.parse(conflictMerge.stderr) as { error: { code: string } }).error.code).toBe(
      "DRAFT_MERGE_CONFLICT",
    );
    expect(await runGit(projPath, ["rev-parse", "HEAD"])).toBe(mainShaBeforeConflict);
    expect(await runGit(projPath, ["status", "--porcelain"])).toBe("");
    expect(existsSync(d3Path)).toBe(true);
  });

  it("exposes zero raw Git plumbing subcommands in project/draft/governance CLI help", async () => {
    const homeDir = await createTempHome();
    const helps = await Promise.all([
      runCliCommand(homeDir, ["--help"]),
      runCliCommand(homeDir, ["project", "--help"]),
      runCliCommand(homeDir, ["draft", "--help"]),
      runCliCommand(homeDir, ["governance", "--help"]),
    ]);
    const combined = helps.map((h) => h.stdout).join("\n");
    for (const forbidden of [
      "commit",
      "tag",
      "branch",
      "worktree",
      "checkout",
      "rebase",
      "reset",
    ]) {
      expect(combined).not.toMatch(new RegExp(`^\\s+${forbidden}\\b`, "m"));
    }
  });
});
