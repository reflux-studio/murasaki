import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CommentService, DesignSystemService, ProjectService } from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMurasakiMcpServer,
  type McpAskUserQuestionInput,
  type McpInlineApprovalRequest,
  type McpTimelineChangedEvent,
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

describe("Unified Murasaki MCP Server (Linear Studio: Commit + PageCheck + Preview + Comments)", () => {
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

    const server = createMurasakiMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "murasaki-test-client", version: "0.2.0" });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    return {
      homeDir,
      proj,
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  it("exposes live preview, comments, inspect, page check, timeline, commit, and ask_user tools without draft or raw git tools", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const { tools } = await ctx.client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "comment_close",
        "comment_list",
        "comment_reply",
        "murasaki_ask_user",
        "murasaki_check_page",
        "murasaki_commit",
        "murasaki_ds_publish",
        "murasaki_ds_query",
        "murasaki_inspect",
        "murasaki_plan",
        "murasaki_timeline",
        "preview_console",
        "preview_inspect",
        "preview_interact",
        "preview_screenshot",
      ]);
      expect(names.some((n) => /draft|merge|git|governance|audit/i.test(n))).toBe(false);

      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(byName.get("murasaki_ask_user")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_plan")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_inspect")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_ds_query")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_check_page")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("murasaki_timeline")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("comment_list")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_inspect")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_screenshot")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("preview_console")?.annotations?.readOnlyHint).toBe(true);
    } finally {
      await ctx.close();
    }
  });

  it("inspects DS assets and runs murasaki_check_page on linear workspace edits", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const dsRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "design-system", designSystemId: "acme-ds", version: "0.1.0" },
      });
      expect(dsRes.isError).not.toBe(true);
      const dsText = (dsRes.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(JSON.parse(dsText).version).toBe("0.1.0");

      const planRes = await ctx.client.callTool({
        name: "murasaki_plan",
        arguments: {
          assetKind: "project",
          assetId: "admin-app",
          title: "Build dashboard",
          steps: [
            { title: "Inspect tokens", status: "done" },
            { title: "Craft layout", status: "in_progress" },
            { title: "Run page check", status: "pending" },
          ],
        },
      });
      expect(planRes.isError).not.toBe(true);
      const planText = (planRes.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(JSON.parse(planText)).toMatchObject({ ok: true, stepCount: 3, cleared: false });

      const pagePath = path.join(ctx.proj.sandboxPath, "apps/main/src/pages/McpCreatedPage.tsx");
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

      const checkRes = await ctx.client.callTool({
        name: "murasaki_check_page",
        arguments: { projectId: "admin-app", skipRuntime: true },
      });
      expect(checkRes.isError).not.toBe(true);
      const checkJson = JSON.parse(
        (checkRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as {
        report: {
          floor: { syntaxErrors: unknown[] };
          delta: { changedPages: string[] };
        };
      };
      expect(checkJson.report.floor.syntaxErrors).toEqual([]);
      expect(checkJson.report.delta.changedPages).toContain("apps/main/src/pages/McpCreatedPage.tsx");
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

    const commentService = new CommentService({ homeDir, projectService });
    const created = await commentService.create("admin-app", "main", {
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
      const unauth = await fetch(loopback.url, { method: "POST", body: "{}" });
      expect(unauth.status).toBe(401);

      const wrongToken = await fetch(loopback.url, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-secret", "Content-Type": "application/json" },
        body: "{}",
      });
      expect(wrongToken.status).toBe(401);

      const transport = new StreamableHTTPClientTransport(new URL(loopback.url), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${loopback.bearerToken}`,
          },
        },
      });
      const client = new Client({ name: "loopback-test-client", version: "0.2.0" });
      await client.connect(transport);

      try {
        const listRes = await client.callTool({
          name: "comment_list",
          arguments: { projectId: "admin-app", includeClosed: false },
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

  it("requires inline human approval on murasaki_commit, writes structured timeline milestones, and serves murasaki_ask_user", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "crm-web",
      name: "CRM Web",
      designSystemId: "acme-ds",
    });

    const approvals: McpInlineApprovalRequest[] = [];
    const timelineEvents: McpTimelineChangedEvent[] = [];
    const askedPayloads: McpAskUserQuestionInput[] = [];
    let allowNext = false;

    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async (req) => {
        approvals.push(req);
        return allowNext
          ? { approved: true }
          : { approved: false, reason: "User wants another pass" };
      },
      onTimelineChanged: (ev) => {
        timelineEvents.push(ev);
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
    const client = new Client({ name: "commit-mcp-client", version: "0.2.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      await writeFile(
        path.join(proj.sandboxPath, "apps", "main", "src", "pages", "StatusPage.tsx"),
        "export function StatusPage() { return <main>Status</main>; }\n",
      );

      // Denied commit MUST not commit and MUST mark highImpact: true
      const deniedRes = await client.callTool({
        name: "murasaki_commit",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
          type: "page",
          title: "Add StatusPage",
          summary: "Added live status overview page.",
        },
      });
      const deniedJson = JSON.parse(
        (deniedRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; cancelled?: boolean };
      expect(deniedJson.ok).toBe(false);
      expect(deniedJson.cancelled).toBe(true);
      expect(approvals.at(-1)?.highImpact).toBe(true);
      expect(timelineEvents).toHaveLength(0);

      // Approved commit creates milestone and fires onTimelineChanged
      allowNext = true;
      const commitRes = await client.callTool({
        name: "murasaki_commit",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
          type: "page",
          title: "Add StatusPage",
          summary: "Added live status overview page.",
        },
      });
      const commitJson = JSON.parse(
        (commitRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
      ) as { ok: boolean; milestone: { type: string; title: string; shortSha: string } };
      expect(commitJson.ok).toBe(true);
      expect(commitJson.milestone.type).toBe("page");
      expect(commitJson.milestone.title).toBe("Add StatusPage");
      expect(timelineEvents).toHaveLength(1);
      expect(timelineEvents[0]?.action).toBe("committed");

      // Inspect timeline via murasaki_timeline
      const tlRes = await client.callTool({
        name: "murasaki_timeline",
        arguments: { assetKind: "project", assetId: "crm-web" },
      });
      const tlJson = JSON.parse((tlRes.content as Array<{ text: string }>)[0]?.text ?? "{}") as {
        timeline: {
          hasUncommittedChanges: boolean;
          milestones: Array<{ type: string; title: string }>;
        };
      };
      expect(tlJson.timeline.hasUncommittedChanges).toBe(false);
      expect(tlJson.timeline.milestones[0]?.type).toBe("page");
      expect(tlJson.timeline.milestones[0]?.title).toBe("Add StatusPage");

      // Interactive question tool returns structured answers and forwards frameId
      const askRes = await client.callTool({
        name: "murasaki_ask_user",
        arguments: {
          assetKind: "project",
          assetId: "crm-web",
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
