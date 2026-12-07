import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CommentService, DesignSystemService, DraftService, ProjectService } from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";
import { createMurasakiMcpServer, startMurasakiLoopbackMcpServer } from "../src/index.js";

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-mcp-test-"));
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

describe("Unified Murasaki MCP Server (Governance + Live Preview + Comments)", () => {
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

    const server = createMurasakiMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "murasaki-test-client", version: "0.1.0" });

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

  it("exposes live preview, comments, inspect, audit, and propose tools without murasaki_edit_draft or raw Git", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const { tools } = await ctx.client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "comment_close",
        "comment_list",
        "comment_reply",
        "murasaki_inspect",
        "murasaki_propose_governance",
        "murasaki_run_audit",
        "preview_console",
        "preview_inspect",
        "preview_interact",
        "preview_screenshot",
      ]);
      expect(names).not.toContain("murasaki_edit_draft");
    } finally {
      await ctx.close();
    }
  });

  it("inspects DS assets, audits native worktree edits, and submits Proposed governance records", async () => {
    const ctx = await setupConnectedMcp();
    try {
      // 1. Inspect DesignSystem
      const dsRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "design-system", designSystemId: "acme-ds", version: "0.1.0" },
      });
      expect(dsRes.isError).not.toBe(true);
      const dsText = (dsRes.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(JSON.parse(dsText).version).toBe("0.1.0");

      // 2. Worktree file reading uses Agent native Read; "file" kind is rejected
      const fileInspectRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: {
          kind: "file" as never,
          projectId: "admin-app",
          draftId: "req-11",
        },
      });
      expect(fileInspectRes.isError).toBe(true);

      // 3. Agent edits file natively inside active Draft worktree, then audits via MCP
      const pagePath = path.join(ctx.draft.worktreePath, "src/pages/McpCreatedPage.tsx");
      await mkdir(path.dirname(pagePath), { recursive: true });
      await writeFile(
        pagePath,
        [
          'import { Button } from "../components/Button";',
          "export function McpCreatedPage() {",
          '  return <main style={{ padding: "var(--primitive-space-4)" }}><Button variant="primary">Save</Button></main>;',
          "}",
        ].join("\n"),
        "utf8",
      );
      expect(existsSync(path.join(ctx.proj.sandboxPath, "src/pages/McpCreatedPage.tsx"))).toBe(
        false,
      );

      // 4. Run Audit on active Draft
      const auditRes = await ctx.client.callTool({
        name: "murasaki_run_audit",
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
        name: "murasaki_propose_governance",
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
        path.join(ctx.draft.worktreePath, ".murasaki", "ddr.json"),
        "utf8",
      );
      expect(JSON.parse(ddrRaw).ddrs).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  it("enforces Bearer auth on Loopback HTTP MCP and round-trips comment_list / comment_reply / comment_close", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "admin-app",
      name: "Admin App",
      designSystemId: "acme-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    await draftService.create("admin-app", {
      id: "req-11",
      title: "Requirement 11",
    });

    const commentService = new CommentService({ homeDir, draftService });
    const created = await commentService.create("admin-app", "req-11", {
      anchor: { kind: "point", frameId: "home", xPercent: 50, yPercent: 25 },
      body: "Tighten card spacing here",
    });

    const events: Array<{ projectId: string; draftId: string; commentId?: string }> = [];
    const loopback = await startMurasakiLoopbackMcpServer({
      homeDir,
      commentService,
      onCommentsChanged: (ev) => events.push(ev),
    });

    try {
      // Unauthenticated & bad token requests MUST fail with 401
      const unauth = await fetch(loopback.url, { method: "POST", body: "{}" });
      expect(unauth.status).toBe(401);

      const wrongToken = await fetch(loopback.url, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-secret", "Content-Type": "application/json" },
        body: "{}",
      });
      expect(wrongToken.status).toBe(401);

      // Connect MCP client with valid Bearer token
      const transport = new StreamableHTTPClientTransport(new URL(loopback.url), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${loopback.bearerToken}`,
          },
        },
      });
      const client = new Client({ name: "loopback-test-client", version: "0.1.0" });
      await client.connect(transport);

      try {
        const listRes = await client.callTool({
          name: "comment_list",
          arguments: { projectId: "admin-app", draftId: "req-11", includeClosed: false },
        });
        expect(listRes.isError).not.toBe(true);
        const listJson = JSON.parse(
          (listRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
        ) as { comments: Array<{ id: string; status: string }> };
        expect(listJson.comments.map((c) => c.id)).toContain(created.id);

        const replyRes = await client.callTool({
          name: "comment_reply",
          arguments: {
            projectId: "admin-app",
            draftId: "req-11",
            commentId: created.id,
            body: "Reduced card padding to --primitive-space-4.",
            authorName: "Codex",
          },
        });
        expect(replyRes.isError).not.toBe(true);
        const replyJson = JSON.parse(
          (replyRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
        ) as {
          comment: {
            status: string;
            messages: Array<{ authorRole: string; body: string }>;
          };
        };
        expect(replyJson.comment.status).toBe("waiting_review");
        expect(replyJson.comment.messages).toHaveLength(2);
        expect(replyJson.comment.messages[0]?.body).toBe("Tighten card spacing here");
        expect(replyJson.comment.messages[1]?.authorRole).toBe("agent");

        const closeRes = await client.callTool({
          name: "comment_close",
          arguments: {
            projectId: "admin-app",
            draftId: "req-11",
            commentId: created.id,
          },
        });
        expect(closeRes.isError).not.toBe(true);
        const closeJson = JSON.parse(
          (closeRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
        ) as { comment: { status: string } };
        expect(closeJson.comment.status).toBe("closed");
        expect(events.length).toBeGreaterThanOrEqual(2);
      } finally {
        await client.close();
      }
    } finally {
      await loopback.close();
    }
  });
});
