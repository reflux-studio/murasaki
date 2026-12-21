import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMurasakiMcpServer } from "@murasaki/mcp";
import { listBundledSkills, readBundledSkill } from "@murasaki/skills";
import { afterEach, describe, expect, it } from "vitest";
import { resetBenchmark } from "../../../benchmarks/b2b-admin-10pages/reset.mjs";

const execFileAsync = promisify(execFile);
const CLI_BIN = path.resolve(import.meta.dirname, "../dist/bin.js");

async function runCliCommand(homeDir: string, args: string[]) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      env: { ...process.env, MURASAKI_HOME: homeDir },
      maxBuffer: 10 * 1024 * 1024,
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

function toolPayload<T>(result: unknown): T {
  const content = (result as { content?: Array<{ text?: string }> }).content;
  return JSON.parse(content?.[0]?.text ?? "{}") as T;
}

const tempDirs: string[] = [];

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Unified Workspace Skills, Token/Workspace Export & 10-Page B-End 1-to-N Loop", () => {
  it("bundles all 10 curated design engineering Skills with valid frontmatter", async () => {
    const skills = listBundledSkills();
    expect(skills.map((s) => s.id)).toEqual([
      "using-murasaki",
      "design-discover",
      "design-architect",
      "design-craft",
      "design-audit",
      "design-revise",
      "design-distill",
      "design-extract",
      "design-deck",
      "design-handoff",
    ]);

    for (const skill of skills) {
      const content = await readBundledSkill(skill.id);
      expect(content).toContain(`name: ${skill.id}`);
      expect(content.length).toBeGreaterThan(150);
    }
  });

  it("exports multi-platform W3C DTCG tokens and clean pure-UI workspace packages without .git or .murasaki", async () => {
    const homeDir = await createTempDir("murasaki-export-home-");
    const tokensOutDir = await createTempDir("murasaki-tokens-out-");
    const workspaceOutDir = await createTempDir("murasaki-workspace-out-");

    await resetBenchmark(homeDir);

    const exportTokensRes = await runCliCommand(homeDir, [
      "ds",
      "export-tokens",
      "b2b-admin-ds",
      "--version",
      "0.1.0",
      "--format",
      "all",
      "--out",
      tokensOutDir,
      "--json",
    ]);
    expect(exportTokensRes.exitCode).toBe(0);

    expect(await readFile(path.join(tokensOutDir, "tokens.css"), "utf8")).toContain(
      "--semantic-accent-primary: #2563eb;",
    );
    expect(await readFile(path.join(tokensOutDir, "tokens.tailwind.css"), "utf8")).toContain(
      "@theme {",
    );
    expect(await readFile(path.join(tokensOutDir, "MurasakiTokens.swift"), "utf8")).toContain(
      "public enum MurasakiTokens",
    );
    expect(await readFile(path.join(tokensOutDir, "MurasakiTokens.kt"), "utf8")).toContain(
      "object MurasakiTokens",
    );
    expect(await readFile(path.join(tokensOutDir, "tokens.qss"), "utf8")).toContain(
      'QPushButton[variant="primary"]',
    );

    const exportWorkspaceRes = await runCliCommand(homeDir, [
      "workspace",
      "export",
      "b2b-admin-app",
      "--out",
      workspaceOutDir,
      "--json",
    ]);
    expect(exportWorkspaceRes.exitCode).toBe(0);

    expect(existsSync(path.join(workspaceOutDir, ".git"))).toBe(false);
    expect(existsSync(path.join(workspaceOutDir, ".murasaki"))).toBe(false);
    expect(existsSync(path.join(workspaceOutDir, "apps/main/src/pages/OrdersListPage.tsx"))).toBe(
      true,
    );

    const handoff = JSON.parse(
      await readFile(path.join(workspaceOutDir, "HANDOFF.json"), "utf8"),
    ) as {
      workspace: { id: string; pages: string[] };
      designSystems: Array<{ id: string; version: string }>;
      acceptedDdrs: Array<{ id: string }>;
    };
    expect(handoff.workspace.id).toBe("b2b-admin-app");
    expect(handoff.workspace.pages).toHaveLength(10);
    expect(handoff.designSystems).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "b2b-admin-ds", version: "0.1.0" })]),
    );
    expect(Array.isArray(handoff.acceptedDdrs)).toBe(true);
  });

  it("completes the 10-page linear 1-to-N loop: extend DS -> publish -> upgrade Workspace -> author Page 11 -> PageCheck -> Commit milestone", async () => {
    const homeDir = await createTempDir("murasaki-bench-loop-");
    const seeded = await resetBenchmark(homeDir);
    expect(seeded.pageCount).toBe(10);
    expect(seeded.auditPassed).toBe(true);
    expect(seeded.workspaceId).toBe("b2b-admin-app");

    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async () => ({ approved: true }),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "claude-code-sim", version: "0.2.0" });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    try {
      // 1. Inspect DS v0.1.0 via MCP and confirm Drawer is absent.
      const inspectV1 = await mcpClient.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "registry-ds", dsId: "b2b-admin-ds", version: "0.1.0" },
      });
      const v1Snapshot = toolPayload<{ snapshot: { assets: Array<{ id: string }> } }>(inspectV1);
      expect(v1Snapshot.snapshot.assets.map((a) => a.id)).toContain("button");
      expect(v1Snapshot.snapshot.assets.map((a) => a.id)).not.toContain("drawer");

      // 2. Extend DS with Drawer component + entity-edit-drawer pattern + ddr-0003 and publish v0.2.0.
      const dsRoot = path.join(seeded.workspaceSandboxPath, "design-systems", "b2b-admin-ds");
      await mkdir(path.join(dsRoot, "components"), { recursive: true });
      await writeFile(
        path.join(dsRoot, "components", "drawer.component.json"),
        JSON.stringify(
          {
            id: "drawer",
            name: "Drawer",
            description: "Slide-over right drawer with sticky footer.",
            props: [
              {
                name: "width",
                type: '"400px" | "640px" | "960px"',
                default: '"640px"',
                description: "Drawer panel width",
              },
            ],
            usage: {
              whenToUse: ["Editing entities with >5 fields while preserving table context."],
              whenNotToUse: ["Simple destructive confirmation."],
              instead: [{ scenario: "Destructive confirm", use: "destructive-confirm-modal" }],
            },
          },
          null,
          2,
        ),
      );
      const patternsPath = path.join(dsRoot, "patterns", "index.json");
      const patternsJson = JSON.parse(await readFile(patternsPath, "utf8")) as {
        patterns: unknown[];
      };
      patternsJson.patterns.push({
        id: "entity-edit-drawer",
        name: "Entity Edit Drawer",
        description: "640px slide-over drawer with sticky footer actions.",
        slots: [
          { name: "header", required: true, description: "Title and close trigger" },
          { name: "form", required: true, description: "Structured >5 field form" },
          { name: "footer", required: true, description: "Cancel left, primary submit right" },
        ],
        triggers: ["Edit button on CRUD list row"],
        components: ["drawer", "button"],
      });
      await writeFile(patternsPath, JSON.stringify(patternsJson, null, 2));

      const ddrPath = path.join(dsRoot, "ddr", "index.json");
      const ddrJson = JSON.parse(await readFile(ddrPath, "utf8")) as { ddrs: unknown[] };
      ddrJson.ddrs.push({
        id: "ddr-0003",
        title: "Use 640px Drawer for >5 field edits",
        status: "Accepted",
        rationale: "Validated in Requirement 11 customer directory editing flow.",
        decision: "Forms with >5 fields use 640px Drawer via entity-edit-drawer pattern.",
        createdAt: new Date().toISOString(),
      });
      await writeFile(ddrPath, JSON.stringify(ddrJson, null, 2));

      const publishRes = await runCliCommand(homeDir, [
        "ds",
        "publish",
        "--workspace",
        "b2b-admin-app",
        "--ds",
        "b2b-admin-ds",
        "--bump",
        "minor",
        "--title",
        "Add Drawer, entity-edit-drawer & ddr-0003",
        "--json",
      ]);
      expect(publishRes.exitCode).toBe(0);
      const publishJson = JSON.parse(publishRes.stdout) as {
        release: { version: string };
        summary: { recommendedBump: string };
      };
      expect(publishJson.release.version).toBe("0.2.0");
      expect(publishJson.summary.recommendedBump).toBe("minor");

      const upgradeRes = await runCliCommand(homeDir, [
        "workspace",
        "upgrade-ds",
        "b2b-admin-app",
        "b2b-admin-ds",
        "0.2.0",
        "--json",
      ]);
      expect(upgradeRes.exitCode).toBe(0);
      expect(
        (JSON.parse(upgradeRes.stdout) as { result: { toVersion: string } }).result.toVersion,
      ).toBe("0.2.0");

      // 3. Author Drawer + Page 11 directly in the unified workspace.
      const drawerPath = path.join(
        seeded.workspaceSandboxPath,
        "apps/main/src/components/Drawer.tsx",
      );
      await mkdir(path.dirname(drawerPath), { recursive: true });
      await writeFile(
        drawerPath,
        [
          'import type { ReactNode } from "react";',
          "export function Drawer({ title, children }: { title: string; width?: string; children: ReactNode }) {",
          '  return <aside data-murasaki-component="drawer" style={{ background: "var(--semantic-bg-surface)", padding: "var(--primitive-space-6)" }}><h2>{title}</h2>{children}</aside>;',
          "}",
        ].join("\n"),
        "utf8",
      );

      const page11Path = path.join(
        seeded.workspaceSandboxPath,
        "apps/main/src/pages/CustomerDirectoryPage.tsx",
      );
      await writeFile(
        page11Path,
        [
          'import { Button } from "../components/Button";',
          'import { Drawer } from "../components/Drawer";',
          "export function CustomerDirectoryPage() {",
          "  return (",
          '    <main data-murasaki-page="CustomerDirectoryPage" data-murasaki-pattern="entity-edit-drawer" style={{ padding: "var(--primitive-space-6)", background: "var(--semantic-bg-canvas)" }}>',
          '      <Button variant="primary">Edit Customer</Button>',
          '      <Drawer title="Edit Customer" width="640px"><Button variant="primary">Save</Button></Drawer>',
          "    </main>",
          "  );",
          "}",
        ].join("\n"),
        "utf8",
      );

      // 4. PageCheck sensor detects reused Button + Drawer + entity-edit-drawer with 0 floor errors.
      const checkRes = await mcpClient.callTool({
        name: "murasaki_check_page",
        arguments: { workspaceId: "b2b-admin-app", skipRuntime: true },
      });
      const checkJson = toolPayload<{
        report: {
          floor: { syntaxErrors: unknown[] };
          delta: {
            changedPages: string[];
            reusedComponents: string[];
            reusedPatterns: string[];
          };
        };
      }>(checkRes);
      expect(checkJson.report.floor.syntaxErrors).toEqual([]);
      expect(checkJson.report.delta.changedPages).toContain(
        "apps/main/src/pages/CustomerDirectoryPage.tsx",
      );
      expect(checkJson.report.delta.reusedComponents).toEqual(
        expect.arrayContaining(["button", "drawer"]),
      );
      expect(checkJson.report.delta.reusedPatterns).toContain("entity-edit-drawer");

      // 5. Commit structured milestone via murasaki_commit with workspaceId.
      const commitRes = await mcpClient.callTool({
        name: "murasaki_commit",
        arguments: {
          workspaceId: "b2b-admin-app",
          type: "page",
          title: "Implement CustomerDirectoryPage with Drawer",
          summary: "Added customer directory list with 640px slide-over edit drawer.",
          systemUpdates: ["drawer", "entity-edit-drawer", "ddr-0003"],
        },
      });
      const commitJson = toolPayload<{ ok: boolean; milestone: { type: string; title: string } }>(
        commitRes,
      );
      expect(commitJson.ok).toBe(true);
      expect(commitJson.milestone.type).toBe("page");

      // 6. Inspect workspace via MCP -> inherits Drawer, entity-edit-drawer, ddr-0003, and 11 pages.
      const wsInspect = await mcpClient.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "workspace", workspaceId: "b2b-admin-app" },
      });
      const wsJson = toolPayload<{
        workspace: { pages: string[] };
        designSystem: {
          snapshot: {
            assets: Array<{ id: string }>;
            ddrs: Array<{ id: string; status: string }>;
          };
        };
      }>(wsInspect);
      expect(wsJson.workspace.pages).toContain("apps/main/src/pages/CustomerDirectoryPage.tsx");
      expect(wsJson.workspace.pages).toHaveLength(11);
      expect(wsJson.designSystem.snapshot.assets.map((a) => a.id)).toEqual(
        expect.arrayContaining(["button", "drawer"]),
      );
      expect(
        wsJson.designSystem.snapshot.assets.some(
          (asset) => (asset as { id: string; patterns?: string[] }).id === "entity-edit-drawer",
        ),
      ).toBe(true);
      expect(wsJson.designSystem.snapshot.ddrs.find((ddr) => ddr.id === "ddr-0003")?.status).toBe(
        "Accepted",
      );
    } finally {
      await mcpClient.close();
      await server.close();
    }
  }, 120_000);
});
