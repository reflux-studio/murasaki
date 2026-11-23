import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DesignSystemService, DraftService, ProjectService } from "@palladio/core";
import { afterEach, describe, expect, it } from "vitest";
import { createPalladioMcpServer } from "../src/index.js";

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "palladio-mcp-test-"));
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

describe("Seam 1: Unified Palladio MCP Server & 4 Safe Primitives (Ticket 04)", () => {
  async function setupConnectedMcp() {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "admin-app",
      name: "Admin App",
      designSystemId: "acme-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("admin-app", {
      id: "req-11",
      title: "Requirement 11",
    });

    const server = createPalladioMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "palladio-test-client", version: "0.1.0" });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    return {
      homeDir,
      proj,
      draft,
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  it("exposes strictly the 4 safe high-semantic primitives and zero raw Git/release/promote tools", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const { tools } = await ctx.client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "palladio_edit_draft",
        "palladio_inspect",
        "palladio_propose_governance",
        "palladio_run_audit",
      ]);
    } finally {
      await ctx.close();
    }
  });

  it("executes all 4 primitives end-to-end and blocks sandbox traversal, .git, main tree, and .palladio writes", async () => {
    const ctx = await setupConnectedMcp();
    try {
      // 1. Inspect DesignSystem
      const dsRes = await ctx.client.callTool({
        name: "palladio_inspect",
        arguments: { kind: "design-system", designSystemId: "acme-ds", version: "0.1.0" },
      });
      expect(dsRes.isError).not.toBe(true);
      const dsText = (dsRes.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(JSON.parse(dsText).version).toBe("0.1.0");

      // 2. Reject out-of-sandbox writes and protected ledger writes
      const traversalRes = await ctx.client.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          operation: "write",
          relativePath: "../../projects/admin-app/src/App.tsx",
          content: "// evil",
        },
      });
      expect(traversalRes.isError).toBe(true);
      expect((traversalRes.content as Array<{ text: string }>)[0]?.text).toContain(
        "SANDBOX_BOUNDARY_VIOLATION",
      );

      const absPathRes = await ctx.client.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          operation: "write",
          relativePath: "/tmp/outside.txt",
          content: "// evil",
        },
      });
      expect(absPathRes.isError).toBe(true);

      const protectedLedgerRes = await ctx.client.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          operation: "write",
          relativePath: ".palladio/ddr.json",
          content: '{"ddrs":[]}',
        },
      });
      expect(protectedLedgerRes.isError).toBe(true);

      const gitInternalRes = await ctx.client.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          operation: "write",
          relativePath: ".git/HEAD",
          content: "broken",
        },
      });
      expect(gitInternalRes.isError).toBe(true);

      // 3. Valid edit inside active Draft worktree
      const validEdit = await ctx.client.callTool({
        name: "palladio_edit_draft",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          operation: "write",
          relativePath: "src/pages/McpCreatedPage.tsx",
          content: [
            'import { Button } from "../components/Button";',
            "export function McpCreatedPage() {",
            '  return <main style={{ padding: "var(--primitive-space-4)" }}><Button variant="primary">Save</Button></main>;',
            "}",
          ].join("\n"),
        },
      });
      expect(validEdit.isError).not.toBe(true);
      expect(existsSync(path.join(ctx.draft.worktreePath, "src/pages/McpCreatedPage.tsx"))).toBe(
        true,
      );
      expect(existsSync(path.join(ctx.proj.sandboxPath, "src/pages/McpCreatedPage.tsx"))).toBe(
        false,
      );

      // 4. Run Audit on active Draft
      const auditRes = await ctx.client.callTool({
        name: "palladio_run_audit",
        arguments: { projectId: "admin-app", draftId: "req-11" },
      });
      expect(auditRes.isError).not.toBe(true);
      const auditJson = JSON.parse(
        (auditRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        report: { passed: boolean; dsDelta: { addedPages: string[] } };
      };
      expect(auditJson.report.passed).toBe(true);
      expect(auditJson.report.dsDelta.addedPages).toContain("src/pages/McpCreatedPage.tsx");

      // 5. Submit Proposed governance change (must remain Proposed, not Accepted)
      const propRes = await ctx.client.callTool({
        name: "palladio_propose_governance",
        arguments: {
          projectId: "admin-app",
          draftId: "req-11",
          kind: "ddr",
          scope: "project",
          title: "Primary save action uses primary Button",
          payload: {
            id: "ddr-mcp-1",
            rationale: "Consistent form submission affordance",
            decision: "Use Button variant=primary for Save actions",
          },
        },
      });
      expect(propRes.isError).not.toBe(true);
      const propJson = JSON.parse(
        (propRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        proposal: { status: string };
      };
      expect(propJson.proposal.status).toBe("Proposed");

      const ddrRaw = await readFile(
        path.join(ctx.draft.worktreePath, ".palladio", "ddr.json"),
        "utf8",
      );
      expect(JSON.parse(ddrRaw).ddrs).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
