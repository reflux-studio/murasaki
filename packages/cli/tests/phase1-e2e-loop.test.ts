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

describe("Linear Studio Skills, Token/Workspace Export & 10-Page B-End 1-to-N Loop", () => {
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
    const projectOutDir = await createTempDir("murasaki-proj-out-");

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

    const exportProjRes = await runCliCommand(homeDir, [
      "project",
      "export",
      "b2b-admin-app",
      "--out",
      projectOutDir,
      "--json",
    ]);
    expect(exportProjRes.exitCode).toBe(0);

    expect(existsSync(path.join(projectOutDir, ".git"))).toBe(false);
    expect(existsSync(path.join(projectOutDir, ".murasaki"))).toBe(false);
    expect(existsSync(path.join(projectOutDir, "apps/main/src/pages/OrdersListPage.tsx"))).toBe(true);

    const handoff = JSON.parse(
      await readFile(path.join(projectOutDir, "HANDOFF.json"), "utf8"),
    ) as {
      project: { pages: string[] };
      designSystem: { id: string; version: string; components: Array<{ id: string }> };
      acceptedDdrs: Array<{ id: string }>;
    };
    expect(handoff.project.pages).toHaveLength(10);
    expect(handoff.designSystem.id).toBe("b2b-admin-ds");
    expect(handoff.designSystem.version).toBe("0.1.0");
    expect(handoff.designSystem.components.length).toBeGreaterThan(0);
    expect(handoff.acceptedDdrs.map((d) => d.id)).toEqual(["ddr-0001", "ddr-0002"]);
  });

  it("completes the 10-page linear 1-to-N loop: extend DS -> upgrade Project -> author Page 11 -> PageCheck -> Commit milestone", async () => {
    const homeDir = await createTempDir("murasaki-bench-loop-");
    const seeded = await resetBenchmark(homeDir);
    expect(seeded.pageCount).toBe(10);
    expect(seeded.auditPassed).toBe(true);

    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async () => ({ approved: true }),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "claude-code-sim", version: "0.2.0" });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    try {
      // 1. Inspect DS v0.1.0 via MCP and confirm Drawer is absent
      const inspectV1 = await mcpClient.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "design-system", designSystemId: "b2b-admin-ds", version: "0.1.0" },
      });
      const v1Snapshot = JSON.parse(
        (inspectV1.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { snapshot: { components: Array<{ id: string }> } };
      expect(v1Snapshot.snapshot.components.map((c) => c.id)).toEqual(["button"]);

      // 2. Extend DS with Drawer component + entity-edit-drawer pattern + ddr-0003 and release v0.2.0
      const dsRoot = path.join(homeDir, "design-systems", "b2b-admin-ds");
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

      expect(
        (
          await runCliCommand(homeDir, [
            "ds",
            "release",
            "b2b-admin-ds",
            "--bump",
            "minor",
            "--notes",
            "Add Drawer, entity-edit-drawer & ddr-0003",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      expect(
        (await runCliCommand(homeDir, ["project", "upgrade", "b2b-admin-app", "0.2.0", "--json"]))
          .exitCode,
      ).toBe(0);

      // 3. Author Drawer + Page 11 directly in the linear project workspace
      const drawerPath = path.join(seeded.projectSandboxPath, "src/components/Drawer.tsx");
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
        seeded.projectSandboxPath,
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

      // 4. PageCheck sensor detects reused Button + Drawer + entity-edit-drawer with 0 floor errors
      const checkRes = await mcpClient.callTool({
        name: "murasaki_check_page",
        arguments: { projectId: "b2b-admin-app", skipRuntime: true },
      });
      const checkJson = JSON.parse(
        (checkRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        report: {
          floor: { syntaxErrors: unknown[] };
          delta: {
            changedPages: string[];
            reusedComponents: string[];
            reusedPatterns: string[];
          };
        };
      };
      expect(checkJson.report.floor.syntaxErrors).toEqual([]);
      expect(checkJson.report.delta.changedPages).toContain("apps/main/src/pages/CustomerDirectoryPage.tsx");
      expect(checkJson.report.delta.reusedComponents).toEqual(
        expect.arrayContaining(["button", "drawer"]),
      );
      expect(checkJson.report.delta.reusedPatterns).toContain("entity-edit-drawer");

      // 5. Commit structured milestone via murasaki_commit
      const commitRes = await mcpClient.callTool({
        name: "murasaki_commit",
        arguments: {
          assetKind: "project",
          assetId: "b2b-admin-app",
          type: "page",
          title: "Implement CustomerDirectoryPage with Drawer",
          summary: "Added customer directory list with 640px slide-over edit drawer.",
          systemUpdates: ["drawer", "entity-edit-drawer", "ddr-0003"],
        },
      });
      const commitJson = JSON.parse(
        (commitRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; milestone: { type: string; title: string } };
      expect(commitJson.ok).toBe(true);
      expect(commitJson.milestone.type).toBe("page");

      // 6. Inspect project via MCP -> inherits Drawer, entity-edit-drawer, ddr-0003, and 11 pages
      const projInspect = await mcpClient.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "project", projectId: "b2b-admin-app" },
      });
      const projJson = JSON.parse(
        (projInspect.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        pages: string[];
        designSystemSnapshot: {
          manifest: { currentVersion: string };
          components: Array<{ id: string }>;
          patterns: Array<{ id: string }>;
          ddrs: Array<{ id: string; status: string }>;
        };
      };
      expect(projJson.pages).toContain("apps/main/src/pages/CustomerDirectoryPage.tsx");
      expect(projJson.pages).toHaveLength(11);
      expect(projJson.designSystemSnapshot.manifest.currentVersion).toBe("0.2.0");
      expect(projJson.designSystemSnapshot.components.map((c) => c.id)).toEqual([
        "button",
        "drawer",
      ]);
      expect(projJson.designSystemSnapshot.patterns.map((p) => p.id)).toContain(
        "entity-edit-drawer",
      );
      expect(projJson.designSystemSnapshot.ddrs.find((d) => d.id === "ddr-0003")?.status).toBe(
        "Accepted",
      );
    } finally {
      await mcpClient.close();
      await server.close();
    }
  }, 60_000);
});
