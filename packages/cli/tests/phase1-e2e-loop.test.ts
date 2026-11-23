import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPalladioMcpServer } from "@palladio/mcp";
import { listBundledSkills, readBundledSkill } from "@palladio/skills";
import { afterEach, describe, expect, it } from "vitest";
import { resetBenchmark } from "../../../benchmarks/b2b-admin-10pages/reset.mjs";

const execFileAsync = promisify(execFile);
const CLI_BIN = path.resolve(import.meta.dirname, "../dist/bin.js");

async function runCliCommand(homeDir: string, args: string[]) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      env: { ...process.env, PALLADIO_HOME: homeDir },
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

describe("Ticket 08: Curated Skills, Token/Workspace Export & 10-Page B-End 1-to-N Loop", () => {
  it("bundles all 6 curated Skills with valid frontmatter and domain vocabulary", async () => {
    const skills = listBundledSkills();
    expect(skills.map((s) => s.id)).toEqual([
      "ds-extract",
      "ds-author",
      "design-page",
      "design-audit",
      "design-promote",
      "design-handoff",
    ]);

    for (const skill of skills) {
      const content = await readBundledSkill(skill.id);
      expect(content).toContain(`name: ${skill.id}`);
      expect(content).toContain("## Workflow");
    }
  });

  it("exports multi-platform W3C DTCG tokens and clean pure-UI workspace packages without .git or .palladio", async () => {
    const homeDir = await createTempDir("palladio-export-home-");
    const tokensOutDir = await createTempDir("palladio-tokens-out-");
    const projectOutDir = await createTempDir("palladio-proj-out-");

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
    expect(await readFile(path.join(tokensOutDir, "PalladioTokens.swift"), "utf8")).toContain(
      "public enum PalladioTokens",
    );
    expect(await readFile(path.join(tokensOutDir, "PalladioTokens.kt"), "utf8")).toContain(
      "object PalladioTokens",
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
    expect(existsSync(path.join(projectOutDir, ".palladio"))).toBe(false);
    expect(existsSync(path.join(projectOutDir, "src/pages/OrdersListPage.tsx"))).toBe(true);

    const handoff = JSON.parse(
      await readFile(path.join(projectOutDir, "HANDOFF.json"), "utf8"),
    ) as {
      project: { pages: string[] };
      designSystem: { id: string; version: string; components: Array<{ targetMapping: unknown }> };
      acceptedDdrs: Array<{ id: string }>;
    };
    expect(handoff.project.pages).toHaveLength(10);
    expect(handoff.designSystem.id).toBe("b2b-admin-ds");
    expect(handoff.designSystem.version).toBe("0.1.0");
    expect(handoff.designSystem.components[0]?.targetMapping).toBeDefined();
    expect(handoff.acceptedDdrs.map((d) => d.id)).toEqual(["ddr-0001", "ddr-0002"]);
  });

  it("completes the 10-page benchmark 1-to-N loop: Req #11 extends Drawer -> audit -> Promote DDR/Pattern -> Req #12 inherits them via MCP", async () => {
    const homeDir = await createTempDir("palladio-bench-loop-");
    const seeded = await resetBenchmark(homeDir);
    expect(seeded.pageCount).toBe(10);
    expect(seeded.auditPassed).toBe(true);

    // Connect an MCP client mirroring a local Coding Agent (Claude Code)
    const server = createPalladioMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "claude-code-sim", version: "0.1.0" });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    try {
      // 1. Requirement #11 starts in an isolated Draft
      expect(
        (
          await runCliCommand(homeDir, [
            "draft",
            "create",
            "b2b-admin-app",
            "req-11",
            "--title",
            "Customer Edit Drawer Flow",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      // Agent inspects DesignSystem via MCP and discovers Drawer is missing
      const inspectV1 = await mcpClient.callTool({
        name: "palladio_inspect",
        arguments: { kind: "design-system", designSystemId: "b2b-admin-ds", version: "0.1.0" },
      });
      const v1Snapshot = JSON.parse(
        (inspectV1.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { snapshot: { components: Array<{ id: string }> } };
      expect(v1Snapshot.snapshot.components.map((c) => c.id)).toEqual(["button"]);

      // 2. Agent invokes ds-author flow: propose Drawer Product Component + entity-edit-drawer Pattern
      const propDrawerRes = await mcpClient.callTool({
        name: "palladio_propose_governance",
        arguments: {
          projectId: "b2b-admin-app",
          draftId: "req-11",
          id: "prop-req11-drawer",
          kind: "component",
          scope: "design-system",
          title: "Add ProductDrawer for multi-field editing",
          payload: {
            id: "drawer",
            name: "Drawer",
            description: "Slide-over right drawer with sticky footer.",
            variants: { width: { values: ["400px", "640px", "960px"], default: "640px" } },
            usage: {
              whenToUse: ["Editing entities with >5 fields while preserving table context."],
              avoid: ["Simple destructive confirmation."],
              instead: [{ scenario: "Destructive confirm", use: "destructive-confirm-modal" }],
            },
            targetMapping: {
              "react-base-ui": { component: "Drawer" },
              antd: { component: "Drawer" },
            },
          },
        },
      });
      expect(propDrawerRes.isError).not.toBe(true);

      const propPatternRes = await mcpClient.callTool({
        name: "palladio_propose_governance",
        arguments: {
          projectId: "b2b-admin-app",
          draftId: "req-11",
          id: "prop-req11-pattern",
          kind: "pattern",
          scope: "design-system",
          title: "Add entity-edit-drawer Pattern",
          payload: {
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
          },
        },
      });
      expect(propPatternRes.isError).not.toBe(true);

      // Human reviewer confirms Promote -> DesignSystem releases v0.2.0 & v0.3.0, Project upgrades
      expect(
        (
          await runCliCommand(homeDir, [
            "governance",
            "promote",
            "b2b-admin-app",
            "prop-req11-drawer",
            "--draft",
            "req-11",
            "--bump",
            "minor",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      expect(
        (
          await runCliCommand(homeDir, [
            "governance",
            "promote",
            "b2b-admin-app",
            "prop-req11-pattern",
            "--draft",
            "req-11",
            "--bump",
            "minor",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      // Close req-11 temporarily or upgrade Project to 0.3.0 and continue in fresh req-11-page Draft
      expect(
        (await runCliCommand(homeDir, ["draft", "discard", "b2b-admin-app", "req-11", "--json"]))
          .exitCode,
      ).toBe(0);
      expect(
        (await runCliCommand(homeDir, ["project", "upgrade", "b2b-admin-app", "0.3.0", "--json"]))
          .exitCode,
      ).toBe(0);
      expect(
        (
          await runCliCommand(homeDir, [
            "draft",
            "create",
            "b2b-admin-app",
            "req-11-impl",
            "--title",
            "Implement Requirement 11 with Drawer",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      // Agent authors Drawer component + Page 11 inside active Draft via MCP
      await mcpClient.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "b2b-admin-app",
          draftId: "req-11-impl",
          operation: "write",
          relativePath: "src/components/Drawer.tsx",
          content: [
            'import type { ReactNode } from "react";',
            "export function Drawer({ title, children }: { title: string; width?: string; children: ReactNode }) {",
            '  return <aside data-palladio-component="drawer" style={{ background: "var(--semantic-bg-surface)", padding: "var(--primitive-space-6)" }}><h2>{title}</h2>{children}</aside>;',
            "}",
          ].join("\n"),
        },
      });

      await mcpClient.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "b2b-admin-app",
          draftId: "req-11-impl",
          operation: "write",
          relativePath: "src/pages/CustomerDirectoryPage.tsx",
          content: [
            'import { Button } from "../components/Button";',
            'import { Drawer } from "../components/Drawer";',
            "export function CustomerDirectoryPage() {",
            "  return (",
            '    <main data-palladio-page="CustomerDirectoryPage" data-palladio-pattern="entity-edit-drawer" style={{ padding: "var(--primitive-space-6)", background: "var(--semantic-bg-canvas)" }}>',
            '      <Button variant="primary">Edit Customer</Button>',
            '      <Drawer title="Edit Customer" width="640px"><Button variant="primary">Save</Button></Drawer>',
            "    </main>",
            "  );",
            "}",
          ].join("\n"),
        },
      });

      // Baseline Audit passes and DS Delta captures both Button & Drawer + entity-edit-drawer
      const auditRes = await mcpClient.callTool({
        name: "palladio_run_audit",
        arguments: { projectId: "b2b-admin-app", draftId: "req-11-impl" },
      });
      const auditJson = JSON.parse(
        (auditRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        report: {
          passed: boolean;
          dsDelta: {
            addedPages: string[];
            reusedComponents: string[];
            reusedPatterns: string[];
          };
        };
      };
      expect(auditJson.report.passed).toBe(true);
      expect(auditJson.report.dsDelta.addedPages).toEqual(["src/pages/CustomerDirectoryPage.tsx"]);
      expect(auditJson.report.dsDelta.reusedComponents).toEqual(["button", "drawer"]);
      expect(auditJson.report.dsDelta.reusedPatterns).toContain("entity-edit-drawer");

      // Propose new DDR during Req #11 review, Promote upstream to v0.4.0, merge Req #11, upgrade Project
      await mcpClient.callTool({
        name: "palladio_propose_governance",
        arguments: {
          projectId: "b2b-admin-app",
          draftId: "req-11-impl",
          id: "prop-ddr-0003",
          kind: "ddr",
          scope: "design-system",
          title: "Use 640px Drawer for >5 field edits",
          payload: {
            id: "ddr-0003",
            rationale: "Validated in Requirement 11 customer directory editing flow.",
            decision: "Forms with >5 fields use 640px Drawer via entity-edit-drawer pattern.",
          },
        },
      });

      expect(
        (
          await runCliCommand(homeDir, [
            "governance",
            "promote",
            "b2b-admin-app",
            "prop-ddr-0003",
            "--draft",
            "req-11-impl",
            "--bump",
            "minor",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);
      expect(
        (await runCliCommand(homeDir, ["draft", "merge", "b2b-admin-app", "req-11-impl", "--json"]))
          .exitCode,
      ).toBe(0);
      expect(
        (await runCliCommand(homeDir, ["project", "upgrade", "b2b-admin-app", "0.4.0", "--json"]))
          .exitCode,
      ).toBe(0);

      // 3. Requirement #12 opens and inspects via MCP -> inherits Drawer, entity-edit-drawer, and ddr-0003!
      expect(
        (
          await runCliCommand(homeDir, [
            "draft",
            "create",
            "b2b-admin-app",
            "req-12",
            "--title",
            "Supplier Edit Page",
            "--json",
          ])
        ).exitCode,
      ).toBe(0);

      const proj12 = await mcpClient.callTool({
        name: "palladio_inspect",
        arguments: { kind: "project", projectId: "b2b-admin-app", draftId: "req-12" },
      });
      const proj12Json = JSON.parse(
        (proj12.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        pages: string[];
        designSystemSnapshot: {
          manifest: { currentVersion: string };
          components: Array<{ id: string }>;
          patterns: Array<{ id: string }>;
          ddrs: Array<{ id: string; status: string }>;
        };
      };

      expect(proj12Json.pages).toContain("src/pages/CustomerDirectoryPage.tsx");
      expect(proj12Json.pages).toHaveLength(11);
      expect(proj12Json.designSystemSnapshot.manifest.currentVersion).toBe("0.4.0");
      expect(proj12Json.designSystemSnapshot.components.map((c) => c.id)).toEqual([
        "button",
        "drawer",
      ]);
      expect(proj12Json.designSystemSnapshot.patterns.map((p) => p.id)).toContain(
        "entity-edit-drawer",
      );
      expect(proj12Json.designSystemSnapshot.ddrs.find((d) => d.id === "ddr-0003")?.status).toBe(
        "Accepted",
      );
    } finally {
      await mcpClient.close();
      await server.close();
    }
  });
});
