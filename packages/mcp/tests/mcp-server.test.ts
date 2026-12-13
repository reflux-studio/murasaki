import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CommentService, DesignSystemService, DraftService, ProjectService } from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMurasakiMcpServer,
  type McpAskUserQuestionInput,
  type McpDraftLifecycleEvent,
  type McpInlineApprovalRequest,
  startMurasakiLoopbackMcpServer,
} from "../src/index.js";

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

  it("exposes live preview, comments, inspect, audit, governance, and pure Draft lifecycle tools", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const { tools } = await ctx.client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "comment_close",
        "comment_list",
        "comment_reply",
        "murasaki_ask_user",
        "murasaki_discard_draft",
        "murasaki_finalize_draft",
        "murasaki_inspect",
        "murasaki_open_draft",
        "murasaki_propose_governance",
        "murasaki_run_audit",
        "preview_console",
        "preview_inspect",
        "preview_interact",
        "preview_screenshot",
      ]);
      expect(names).not.toContain("murasaki_edit_draft");
      expect(names).not.toContain("murasaki_propose_change");
      expect(names.some((n) => /merge|release|git/i.test(n))).toBe(false);

      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(byName.get("murasaki_ask_user")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_inspect")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("comment_list")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_inspect")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_screenshot")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_console")?.annotations?.readOnlyHint).toBe(true);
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

  it("opens, inspects, finalizes, and discards single-asset Drafts via inline approval hooks", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "crm-web",
      name: "CRM Web",
      designSystemId: "acme-ds",
    });

    const approvals: McpInlineApprovalRequest[] = [];
    const lifecycleEvents: McpDraftLifecycleEvent[] = [];
    let allowNext = false;

    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async (req) => {
        approvals.push(req);
        return allowNext ? { approved: true } : { approved: false, reason: "Denied in test" };
      },
      onDraftLifecycleChanged: (ev) => {
        lifecycleEvents.push(ev);
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "draft-mcp-client", version: "0.1.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // Opening a draft is lightweight & does NOT prompt for approval even when allowNext is false
      const openRes = await client.callTool({
        name: "murasaki_open_draft",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
          title: "Polish status pills",
        },
      });
      const openJson = JSON.parse(
        (openRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        ok: boolean;
        draft: { id: string; worktreePath: string };
      };
      expect(openJson.ok).toBe(true);
      expect(openJson.draft.id).toMatch(/^d-polish-status-pills/);
      expect(approvals).toHaveLength(0);
      expect(lifecycleEvents.at(-1)?.action).toBe("opened");

      // Inspect drafts
      const draftsRes = await client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "drafts", projectId: "crm-web" },
      });
      const draftsJson = JSON.parse(
        (draftsRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { drafts: Array<{ id: string }> };
      expect(draftsJson.drafts.map((d) => d.id)).toContain(openJson.draft.id);

      // Native edit in worktree -> denied finalize blocks cleanly with highImpact approval
      await writeFile(
        path.join(openJson.draft.worktreePath, "src", "pages", "StatusPage.tsx"),
        "export function StatusPage() { return null; }\n",
      );
      const deniedFinalizeRes = await client.callTool({
        name: "murasaki_finalize_draft",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
          draftId: openJson.draft.id,
          summary: "Cancelled finalize",
        },
      });
      const deniedFinalizeJson = JSON.parse(
        (deniedFinalizeRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; cancelled?: boolean };
      expect(deniedFinalizeJson.ok).toBe(false);
      expect(deniedFinalizeJson.cancelled).toBe(true);
      expect(approvals.at(-1)?.highImpact).toBe(true);
      expect(lifecycleEvents.some((e) => e.action === "finalized")).toBe(false);

      // Approved finalize merges & creates 1 tag
      allowNext = true;
      const finalizeRes = await client.callTool({
        name: "murasaki_finalize_draft",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
          draftId: openJson.draft.id,
          summary: "Polish status pills",
        },
      });
      const finalizeJson = JSON.parse(
        (finalizeRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; status: string; versionTag: string };
      expect(finalizeJson.ok).toBe(true);
      expect(finalizeJson.status).toBe("finalized");
      expect(finalizeJson.versionTag).toBe("v0.1.0");
      expect(approvals.at(-1)?.highImpact).toBe(true);
      expect(lifecycleEvents.at(-1)?.action).toBe("finalized");

      // Open another draft & discard it
      const open2 = await client.callTool({
        name: "murasaki_open_draft",
        arguments: { assetKind: "design-system", assetId: "acme-ds", title: "Temp DS tweak" },
      });
      const open2Json = JSON.parse((open2.content as Array<{ text: string }>)[0]?.text ?? "{}") as {
        draft: { id: string };
      };
      const discardRes = await client.callTool({
        name: "murasaki_discard_draft",
        arguments: {
          assetKind: "design-system",
          assetId: "acme-ds",
          draftId: open2Json.draft.id,
        },
      });
      const discardJson = JSON.parse(
        (discardRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; draft: { status: string } };
      expect(discardJson.ok).toBe(true);
      expect(discardJson.draft.status).toBe("discarded");
      expect(lifecycleEvents.at(-1)?.action).toBe("discarded");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("blocks forged continueAfterConflict approval bypasses and serves murasaki_ask_user cleanly", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "sec-app", name: "Security App", designSystemId: "acme-ds" });

    let approvalCalls = 0;
    const askedPayloads: McpAskUserQuestionInput[] = [];
    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async () => {
        approvalCalls += 1;
        return { approved: false, reason: "Approval explicitly required" };
      },
      requestUserQuestions: async (input) => {
        askedPayloads.push(input);
        return {
          answered: true,
          answers: [{ questionId: "style", selectedLabels: ["Compact"] }],
        };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "murasaki-security-test", version: "0.1.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const openRes = await client.callTool({
        name: "murasaki_open_draft",
        arguments: { assetKind: "project", assetId: "sec-app", title: "Safety check" },
      });
      const openJson = JSON.parse(
        (openRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        draft: { id: string };
      };

      // Forging continueAfterConflict: true MUST still invoke requestInlineApproval
      const finalizeRes = await client.callTool({
        name: "murasaki_finalize_draft",
        arguments: {
          assetKind: "project",
          assetId: "sec-app",
          draftId: openJson.draft.id,
          summary: "Bypass attempt",
          continueAfterConflict: true,
        },
      });
      const finalizeJson = JSON.parse(
        (finalizeRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; cancelled?: boolean };
      expect(approvalCalls).toBe(1);
      expect(finalizeJson.ok).toBe(false);
      expect(finalizeJson.cancelled).toBe(true);

      // Interactive question tool returns structured answers and forwards frameId
      const askRes = await client.callTool({
        name: "murasaki_ask_user",
        arguments: {
          assetKind: "project",
          assetId: "sec-app",
          draftId: openJson.draft.id,
          title: "Choose direction",
          questions: [
            {
              id: "style",
              question: "Which layout direction fits best?",
              options: [
                { label: "Compact", description: "High density workspace", frameId: "opt-compact" },
                { label: "Airy", description: "Editorial spacious canvas", frameId: "opt-airy" },
              ],
            },
          ],
        },
      });
      const askJson = JSON.parse((askRes.content as Array<{ text: string }>)[0]?.text ?? "{}") as {
        ok: boolean;
        answered?: boolean;
        answers?: Array<{ questionId: string; selectedLabels: string[] }>;
      };
      expect(askJson.ok).toBe(true);
      expect(askJson.answered).toBe(true);
      expect(askJson.answers?.[0]?.selectedLabels).toEqual(["Compact"]);
      expect(askedPayloads[0]?.questions[0]?.options[0]?.frameId).toBe("opt-compact");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
