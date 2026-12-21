import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CommentService, TimelineService, WorkspaceService } from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMurasakiMcpServer,
  type McpAskUserQuestionInput,
  type McpInlineApprovalRequest,
  type McpTimelineChangedEvent,
  startMurasakiLoopbackMcpServer,
} from "../src/index.js";

const tempHomes: string[] = [];
const SKILLS_DIR = path.resolve(import.meta.dirname, "../../skills/skills");
const LEGACY_ASSET_KIND = ["asset", "Kind"].join("");
const LEGACY_PROJECT_ID = ["project", "Id"].join("");
const LEGACY_RELEASE_BUMP = ["release", "Bump"].join("");
const LEGACY_SKILL_STRINGS = [
  ["main", "/"].join(""),
  ["../design-", "systems/"].join(""),
  LEGACY_ASSET_KIND,
  LEGACY_PROJECT_ID,
  ["Permission ", "Mode"].join(""),
  ["permission", "Mode"].join(""),
  ["store/", "ds"].join(""),
  ["git ", "tag"].join(""),
  ["kind", "="].join(""),
  ["current", "Version"].join(""),
  ["ds.json", "#version"].join(""),
];
const SKILL_IDS = [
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
] as const;

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-mcp-test-"));
  tempHomes.push(dir);
  return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const DEFAULT_TOKENS = {
  primitive: {
    color: {
      brand: { $type: "color", $value: "#2563eb" },
    },
  },
  semantic: {
    accent: { primary: { $type: "color", $value: "{primitive.color.brand}" } },
  },
};

async function writeMinimalDsDir(
  dir: string,
  input: { id: string; name: string; tokens?: unknown; withComponent?: boolean },
): Promise<void> {
  await writeJson(path.join(dir, "ds.json"), {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: `${input.name} design system`,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(dir, "tokens", "tokens.dtcg.json"), input.tokens ?? DEFAULT_TOKENS);
  if (input.withComponent) {
    await writeJson(path.join(dir, "components", "button.component.json"), {
      id: "button",
      name: "Button",
      description: "Primary action button.",
      specimen: { file: "code/Button.tsx", export: "Button" },
      props: [{ name: "variant", type: '"primary" | "ghost"', description: "Visual variant" }],
      usage: {
        whenToUse: ["Submitting forms"],
        whenNotToUse: ["Navigation links"],
        instead: [],
      },
    });
    await mkdir(path.join(dir, "code"), { recursive: true });
    await writeFile(
      path.join(dir, "code", "Button.tsx"),
      "export function Button() { return <button>OK</button>; }\n",
      "utf8",
    );
  }
}

function toolPayload<T>(result: unknown): T {
  const content = (result as { content?: Array<{ text?: string }> }).content;
  return JSON.parse(content?.[0]?.text ?? "{}") as T;
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Unified Murasaki MCP Server (single Workspace contract, 15 tools)", () => {
  async function setupConnectedMcp() {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const seed = await workspaceService.init({ id: "ws-seed", name: "Seed" });
    await writeMinimalDsDir(path.join(seed.sandboxPath, "design-systems", "acme-ds"), {
      id: "acme-ds",
      name: "Acme DS",
      withComponent: true,
    });
    await workspaceService.publishLocalDesignSystem("ws-seed", "acme-ds", "minor");
    const ws = await workspaceService.init({
      id: "admin-app",
      name: "Admin App",
      designSystems: [{ id: "acme-ds", version: "0.1.0" }],
    });
    await workspaceService.createApp("admin-app", {
      id: "main",
      name: "Main App",
      targets: ["web-desktop"],
      designSystems: ["acme-ds"],
    });
    await new TimelineService({ homeDir, workspaceService }).commitMilestone({
      workspaceId: "admin-app",
      type: "system",
      title: "Create baseline app",
      summary: "Initial workspace app scaffold.",
    });

    const server = createMurasakiMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "murasaki-test-client", version: "0.2.0" });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    return {
      homeDir,
      workspaceService,
      ws,
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  it("TC-18: exposes all 15 tools with unified workspaceId inputSchema and zero legacy field names", async () => {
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
      expect(names).toHaveLength(15);
      expect(names.some((n) => /draft|merge|git|governance|audit/i.test(n))).toBe(false);

      for (const tool of tools) {
        const schema = tool.inputSchema as {
          properties?: Record<string, unknown>;
          required?: string[];
        };
        const keys = Object.keys(schema.properties ?? {});
        expect(keys, `${tool.name} must declare workspaceId`).toContain("workspaceId");
        expect(keys, `${tool.name} must not declare ${LEGACY_ASSET_KIND}`).not.toContain(
          LEGACY_ASSET_KIND,
        );
        expect(keys, `${tool.name} must not declare ${LEGACY_PROJECT_ID}`).not.toContain(
          LEGACY_PROJECT_ID,
        );
        const serialized = JSON.stringify(tool.inputSchema);
        expect(serialized).not.toContain(LEGACY_ASSET_KIND);
        expect(serialized).not.toContain(LEGACY_PROJECT_ID);
      }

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

      const inspectProps = Object.keys(
        (byName.get("murasaki_inspect")?.inputSchema as { properties?: Record<string, unknown> })
          ?.properties ?? {},
      );
      expect(inspectProps).toEqual(
        expect.arrayContaining(["kind", "workspaceId", "dsId", "version"]),
      );
      const queryProps = Object.keys(
        (byName.get("murasaki_ds_query")?.inputSchema as { properties?: Record<string, unknown> })
          ?.properties ?? {},
      );
      expect(queryProps).toEqual(
        expect.arrayContaining(["workspaceId", "appId", "dsId", "collectionId", "kind", "query"]),
      );
      const publishProps = Object.keys(
        (byName.get("murasaki_ds_publish")?.inputSchema as { properties?: Record<string, unknown> })
          ?.properties ?? {},
      );
      expect(publishProps).toEqual(
        expect.arrayContaining(["workspaceId", "dsId", "bump", "title", "notes", "sessionKey"]),
      );
      const commitProps = Object.keys(
        (byName.get("murasaki_commit")?.inputSchema as { properties?: Record<string, unknown> })
          ?.properties ?? {},
      );
      expect(commitProps).not.toContain(LEGACY_RELEASE_BUMP);
      expect(commitProps).not.toContain("assetId");
    } finally {
      await ctx.close();
    }
  });

  it("TC-18: all 10 SKILL.md files remove legacy paths/fields and include the workspace invariants", async () => {
    for (const skillId of SKILL_IDS) {
      const content = await readFile(path.join(SKILLS_DIR, skillId, "SKILL.md"), "utf8");
      expect(content).toContain(`name: ${skillId}`);
      expect(content).toContain("workspaceId");
      if (skillId !== "design-handoff") {
        expect(content).toContain("workspace.json#name");
        expect(content).toContain("4–14");
        expect(content).toContain("HARD RULE");
        expect(content).toContain("apps/<appId>/src/pages/");
      }
      for (const forbidden of LEGACY_SKILL_STRINGS) {
        expect(content, `${skillId} must not contain "${forbidden}"`).not.toContain(forbidden);
      }
    }
  });

  it("inspects workspace & registry-ds, runs murasaki_check_page, and plans with workspaceId", async () => {
    const ctx = await setupConnectedMcp();
    try {
      const dsRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "registry-ds", dsId: "acme-ds", version: "0.1.0" },
      });
      expect(dsRes.isError).not.toBe(true);
      const dsJson = toolPayload<{
        version: string;
        snapshot: { manifest: { id: string }; assets: Array<{ id: string }> };
      }>(dsRes);
      expect(dsJson.version).toBe("0.1.0");
      expect(dsJson.snapshot.manifest.id).toBe("acme-ds");
      expect(dsJson.snapshot.assets.map((a) => a.id)).toContain("button");

      const workspacesRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "workspaces" },
      });
      const workspacesJson = toolPayload<{ workspaces: Array<{ id: string }> }>(workspacesRes);
      expect(workspacesJson.workspaces.map((w) => w.id)).toEqual(
        expect.arrayContaining(["ws-seed", "admin-app"]),
      );

      const planRes = await ctx.client.callTool({
        name: "murasaki_plan",
        arguments: {
          workspaceId: "admin-app",
          title: "Build dashboard",
          steps: [
            { title: "Inspect tokens", status: "done" },
            { title: "Craft layout", status: "in_progress" },
            { title: "Run page check", status: "pending" },
          ],
        },
      });
      expect(planRes.isError).not.toBe(true);
      expect(toolPayload(planRes)).toMatchObject({ ok: true, stepCount: 3, cleared: false });

      const pagePath = path.join(ctx.ws.sandboxPath, "apps/main/src/pages/McpCreatedPage.tsx");
      await mkdir(path.dirname(pagePath), { recursive: true });
      await writeFile(
        pagePath,
        [
          "export function McpCreatedPage() {",
          '  return <main style={{ padding: "var(--primitive-space-4)" }}>Created</main>;',
          "}",
        ].join("\n"),
        "utf8",
      );

      const checkRes = await ctx.client.callTool({
        name: "murasaki_check_page",
        arguments: { workspaceId: "admin-app", skipRuntime: true },
      });
      expect(checkRes.isError).not.toBe(true);
      const checkJson = toolPayload<{
        report: {
          floor: { syntaxErrors: unknown[] };
          delta: { changedPages: string[] };
        };
      }>(checkRes);
      expect(checkJson.report.floor.syntaxErrors).toEqual([]);
      expect(checkJson.report.delta.changedPages).toContain(
        "apps/main/src/pages/McpCreatedPage.tsx",
      );

      const wsRes = await ctx.client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "workspace", workspaceId: "admin-app" },
      });
      expect(wsRes.isError).not.toBe(true);
      const wsJson = toolPayload<{
        workspace: { pages: string[] };
        designSystem: { snapshot: { assets: Array<{ id: string }> } };
      }>(wsRes);
      expect(wsJson.workspace.pages).toContain("apps/main/src/pages/McpCreatedPage.tsx");
      expect(wsJson.designSystem.snapshot.assets.map((a) => a.id)).toContain("button");
    } finally {
      await ctx.close();
    }
  });

  it("TC-09: murasaki_ds_query enforces appId scoping and filters by collectionId / dsId / kind / query", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const seed = await workspaceService.init({ id: "ws-query-seed", name: "Query Seed" });
    const extDir = path.join(seed.sandboxPath, "design-systems", "ext-ds");
    await writeJson(path.join(extDir, "ds.json"), {
      schemaVersion: "1",
      id: "ext-ds",
      name: "Ext DS",
      description: "External registry design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(extDir, "tokens", "tokens.dtcg.json"), DEFAULT_TOKENS);
    await writeJson(path.join(extDir, "patterns", "index.json"), {
      patterns: [
        {
          id: "hero-grid",
          name: "Hero Grid",
          description: "Landing hero pattern",
          slots: [
            { name: "header", required: true, description: "Top header slot" },
            { name: "body", required: true, description: "Main body slot" },
          ],
          triggers: ["scroll", "hover"],
          components: ["btn", "badge"],
        },
      ],
    });
    await writeJson(path.join(extDir, "exemplars", "index.json"), {
      exemplars: [
        {
          id: "dashboard-ref",
          name: "Dashboard Reference",
          description: "Dashboard exemplar page",
          route: "/dashboard",
          patterns: ["hero-grid"],
        },
      ],
    });
    const published = await workspaceService.registryService.publish({
      workspaceId: seed.id,
      dsId: "ext-ds",
      bump: "minor",
    });
    expect(published.version).toBe("0.1.0");

    const ws = await workspaceService.init({
      id: "ws-query",
      name: "Query WS",
      designSystems: [{ id: "ext-ds", version: "0.1.0" }],
    });
    const localDir = path.join(ws.sandboxPath, "design-systems", "local-ds");
    await writeJson(path.join(localDir, "ds.json"), {
      schemaVersion: "1",
      id: "local-ds",
      name: "Local DS",
      description: "Local workspace design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(localDir, "tokens", "tokens.dtcg.json"), {
      primitive: {
        color: {
          local: { $type: "color", $value: "#0ea5e9" },
        },
      },
      semantic: {
        primary: { local: { $type: "color", $value: "{primitive.color.local}" } },
      },
    });
    await writeJson(path.join(localDir, "components", "btn.component.json"), {
      id: "btn",
      name: "Button",
      category: "actions",
      description: "Primary button component",
      specimen: { file: "code/Button.tsx", export: "Button" },
      props: [
        {
          name: "variant",
          type: '"solid" | "ghost"',
          default: '"solid"',
          description: "Visual variant of the button",
        },
      ],
      usage: {
        whenToUse: ["Primary action"],
        whenNotToUse: ["Pure route navigation"],
        instead: [{ scenario: "Route change", use: "Link" }],
      },
      keyboard: ["Enter / Space"],
      a11y: ["Native button semantics"],
      responsive: ["mobile"],
      related: ["btn-ghost"],
    });
    await mkdir(path.join(localDir, "code"), { recursive: true });
    await writeFile(
      path.join(localDir, "code", "Button.tsx"),
      "export function Button() { return <button>OK</button>; }\n",
      "utf8",
    );
    await writeJson(path.join(localDir, "motions", "index.json"), {
      motions: [
        {
          id: "fade-in",
          name: "Fade In",
          description: "Fade in entrance motion",
          duration: "200ms",
          easing: "cubic-bezier(0.2, 0, 0, 1)",
          reducedMotion: "opacity: 0",
        },
      ],
    });
    await writeJson(path.join(localDir, "collections", "charts", "bar-chart.json"), {
      id: "bar-chart",
      name: "Bar Chart",
      category: "data",
      description: "Bar chart visualization asset",
    });
    await workspaceService.createApp("ws-query", {
      id: "app-a",
      name: "App A",
      targets: ["web-desktop"],
      designSystems: ["ext-ds"],
    });

    const server = createMurasakiMcpServer({ homeDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "query-test-client", version: "0.2.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const isolated = await client.callTool({
        name: "murasaki_ds_query",
        arguments: { workspaceId: "ws-query", appId: "app-a", query: "bar-chart" },
      });
      expect(isolated.isError).not.toBe(true);
      expect(toolPayload<{ count: number }>(isolated).count).toBe(0);

      const byCollection = await client.callTool({
        name: "murasaki_ds_query",
        arguments: { workspaceId: "ws-query", collectionId: "charts", query: "bar" },
      });
      const collectionJson = toolPayload<{
        count: number;
        items: Array<{ kind: string; id: string; collectionId?: string }>;
      }>(byCollection);
      expect(collectionJson.count).toBeGreaterThanOrEqual(1);
      expect(collectionJson.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "asset", id: "bar-chart", collectionId: "charts" }),
        ]),
      );

      const tokens = await client.callTool({
        name: "murasaki_ds_query",
        arguments: {
          workspaceId: "ws-query",
          dsId: "local-ds",
          kind: "token",
          query: "primary",
        },
      });
      const tokenJson = toolPayload<{
        count: number;
        items: Array<{ kind: string; id: string; summary?: string }>;
      }>(tokens);
      expect(tokenJson.count).toBeGreaterThanOrEqual(1);
      expect(tokenJson.items.every((item) => item.kind === "token")).toBe(true);
      expect(tokenJson.items.some((item) => item.id.includes("primary"))).toBe(true);

      const localAssets = await client.callTool({
        name: "murasaki_ds_query",
        arguments: {
          workspaceId: "ws-query",
          dsId: "local-ds",
          kind: "asset",
          query: "btn",
        },
      });
      const localAssetsJson = toolPayload<{
        items: Array<{
          id: string;
          spec?: {
            props?: unknown[];
            usage?: { whenToUse: string[] };
            keyboard?: string[];
            a11y?: string[];
            responsive?: string[];
          };
        }>;
      }>(localAssets);
      const btn = localAssetsJson.items.find((item) => item.id === "btn");
      expect(btn?.spec?.props).toHaveLength(1);
      expect(btn?.spec?.usage?.whenToUse).toEqual(["Primary action"]);
      expect(btn?.spec?.keyboard).toEqual(["Enter / Space"]);
      expect(btn?.spec?.a11y).toEqual(["Native button semantics"]);
      expect(btn?.spec?.responsive).toEqual(["mobile"]);

      const motionRes = await client.callTool({
        name: "murasaki_ds_query",
        arguments: {
          workspaceId: "ws-query",
          dsId: "local-ds",
          kind: "asset",
          query: "fade-in",
        },
      });
      const motionJson = toolPayload<{
        items: Array<{
          id: string;
          spec?: { duration?: string; easing?: string; reducedMotion?: string };
        }>;
      }>(motionRes);
      const fade = motionJson.items.find((item) => item.id === "fade-in");
      expect(fade?.spec?.duration).toBe("200ms");
      expect(fade?.spec?.easing).toBe("cubic-bezier(0.2, 0, 0, 1)");
      expect(fade?.spec?.reducedMotion).toBe("opacity: 0");

      const patternRes = await client.callTool({
        name: "murasaki_ds_query",
        arguments: {
          workspaceId: "ws-query",
          collectionId: "patterns",
          kind: "asset",
          query: "hero-grid",
        },
      });
      const patternJson = toolPayload<{
        items: Array<{
          id: string;
          spec?: {
            slots?: unknown[];
            triggers?: string[];
            components?: string[];
          };
        }>;
      }>(patternRes);
      const hero = patternJson.items.find((item) => item.id === "hero-grid");
      expect(hero?.spec?.slots).toHaveLength(2);
      expect(hero?.spec?.triggers).toEqual(["scroll", "hover"]);
      expect(hero?.spec?.components).toEqual(["btn", "badge"]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("enforces Bearer auth on Loopback HTTP MCP and round-trips comment_list / comment_reply / comment_close with workspaceId", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "admin-app", name: "Admin App" });

    const commentService = new CommentService({ homeDir });
    const created = await commentService.create("admin-app", {
      anchor: { kind: "point", frameId: "home", xPercent: 50, yPercent: 25 },
      body: "Tighten card spacing here",
    });

    const events: Array<{ workspaceId: string; commentId?: string }> = [];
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
          arguments: { workspaceId: "admin-app", route: "/" },
        });
        expect(listRes.isError).not.toBe(true);
        const listJson = toolPayload<{ comments: Array<{ id: string; status: string }> }>(listRes);
        expect(listJson.comments.map((c) => c.id)).toContain(created.id);

        const replyRes = await client.callTool({
          name: "comment_reply",
          arguments: {
            workspaceId: "admin-app",
            commentId: created.id,
            body: "Reduced card padding to --primitive-space-4.",
            authorName: "Codex",
          },
        });
        expect(replyRes.isError).not.toBe(true);
        const replyJson = toolPayload<{
          comment: {
            status: string;
            messages: Array<{ authorRole: string; body: string }>;
          };
        }>(replyRes);
        expect(replyJson.comment.status).toBe("waiting_review");
        expect(replyJson.comment.messages).toHaveLength(2);
        expect(replyJson.comment.messages[0]?.body).toBe("Tighten card spacing here");
        expect(replyJson.comment.messages[1]?.authorRole).toBe("agent");

        const closeRes = await client.callTool({
          name: "comment_close",
          arguments: {
            workspaceId: "admin-app",
            commentId: created.id,
          },
        });
        expect(closeRes.isError).not.toBe(true);
        const closeJson = toolPayload<{ comment: { status: string } }>(closeRes);
        expect(closeJson.comment.status).toBe("closed");
        expect(events.length).toBeGreaterThanOrEqual(2);
        expect(events.every((event) => event.workspaceId === "admin-app")).toBe(true);
      } finally {
        await client.close();
      }
    } finally {
      await loopback.close();
      commentService.close();
    }
  });

  it("requires inline human approval on murasaki_commit, writes timeline milestones, and serves ask_user / plan with workspaceId", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const seed = await workspaceService.init({ id: "ws-commit-seed", name: "Commit Seed" });
    await writeMinimalDsDir(path.join(seed.sandboxPath, "design-systems", "acme-ds"), {
      id: "acme-ds",
      name: "Acme DS",
      withComponent: true,
    });
    await workspaceService.publishLocalDesignSystem("ws-commit-seed", "acme-ds", "minor");
    const ws = await workspaceService.init({
      id: "crm-web",
      name: "CRM Web",
      designSystems: [{ id: "acme-ds", version: "0.1.0" }],
    });
    await workspaceService.createApp("crm-web", {
      id: "main",
      name: "Main App",
      targets: ["web-desktop"],
      designSystems: ["acme-ds"],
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
        path.join(ws.sandboxPath, "apps", "main", "src", "pages", "StatusPage.tsx"),
        "export function StatusPage() { return <main>Status</main>; }\n",
        "utf8",
      );

      const deniedRes = await client.callTool({
        name: "murasaki_commit",
        arguments: {
          workspaceId: "crm-web",
          type: "page",
          title: "Add StatusPage",
          summary: "Added live status overview page.",
        },
      });
      const deniedJson = toolPayload<{ ok: boolean; cancelled?: boolean }>(deniedRes);
      expect(deniedJson.ok).toBe(false);
      expect(deniedJson.cancelled).toBe(true);
      expect(approvals.at(-1)?.highImpact).toBe(true);
      expect(approvals.at(-1)?.workspaceId).toBe("crm-web");
      expect(timelineEvents).toHaveLength(0);

      allowNext = true;
      const commitRes = await client.callTool({
        name: "murasaki_commit",
        arguments: {
          workspaceId: "crm-web",
          type: "page",
          title: "Add StatusPage",
          summary: "Added live status overview page.",
        },
      });
      const commitJson = toolPayload<{
        ok: boolean;
        milestone: { type: string; title: string; shortSha: string };
      }>(commitRes);
      expect(commitJson.ok).toBe(true);
      expect(commitJson.milestone.type).toBe("page");
      expect(commitJson.milestone.title).toBe("Add StatusPage");
      expect(timelineEvents).toHaveLength(1);
      expect(timelineEvents[0]?.action).toBe("committed");
      expect(timelineEvents[0]?.workspaceId).toBe("crm-web");

      const tlRes = await client.callTool({
        name: "murasaki_timeline",
        arguments: { workspaceId: "crm-web" },
      });
      const tlJson = toolPayload<{
        timeline: {
          hasUncommittedChanges: boolean;
          milestones: Array<{ type: string; title: string }>;
        };
      }>(tlRes);
      expect(tlJson.timeline.hasUncommittedChanges).toBe(false);
      expect(tlJson.timeline.milestones[0]?.type).toBe("page");
      expect(tlJson.timeline.milestones[0]?.title).toBe("Add StatusPage");

      const askRes = await client.callTool({
        name: "murasaki_ask_user",
        arguments: {
          workspaceId: "crm-web",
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
      const askJson = toolPayload<{
        ok: boolean;
        answered?: boolean;
        answers?: Array<{ questionId: string; selectedLabels: string[] }>;
      }>(askRes);
      expect(askJson.ok).toBe(true);
      expect(askJson.answered).toBe(true);
      expect(askJson.answers?.[0]?.selectedLabels).toEqual(["Compact"]);
      expect(askedPayloads[0]?.workspaceId).toBe("crm-web");
      expect(askedPayloads[0]?.questions[0]?.options[0]?.frameId).toBe("opt-compact");

      const planRes = await client.callTool({
        name: "murasaki_plan",
        arguments: {
          workspaceId: "crm-web",
          title: "Ship page",
          steps: [
            { title: "Build", status: "done" },
            { title: "Audit", status: "in_progress" },
            { title: "Commit", status: "pending" },
          ],
        },
      });
      expect(toolPayload(planRes)).toMatchObject({ ok: true, stepCount: 3, cleared: false });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes local DesignSystem via murasaki_ds_publish with auto dsId selection and deterministic diff summary", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "ds-ws", name: "DS Workspace" });
    const dsDir = path.join(ws.sandboxPath, "design-systems", "acme-ds");
    await writeMinimalDsDir(dsDir, {
      id: "acme-ds",
      name: "Acme DS",
      withComponent: true,
    });

    const approvals: McpInlineApprovalRequest[] = [];
    let allowNext = false;
    const server = createMurasakiMcpServer({
      homeDir,
      requestInlineApproval: async (req) => {
        approvals.push(req);
        return allowNext ? { approved: true } : { approved: false, reason: "Not yet" };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "publish-mcp-client", version: "0.2.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const denied = await client.callTool({
        name: "murasaki_ds_publish",
        arguments: { workspaceId: "ds-ws", bump: "minor" },
      });
      const deniedJson = toolPayload<{ ok: boolean; cancelled?: boolean }>(denied);
      expect(deniedJson.ok).toBe(false);
      expect(deniedJson.cancelled).toBe(true);
      expect(approvals.at(-1)).toMatchObject({
        workspaceId: "ds-ws",
        dsId: "acme-ds",
        highImpact: true,
      });
      expect(approvals.at(-1)?.title).toContain("acme-ds v0.1.0");

      allowNext = true;
      const first = await client.callTool({
        name: "murasaki_ds_publish",
        arguments: { workspaceId: "ds-ws", bump: "minor" },
      });
      expect(first.isError).not.toBe(true);
      const firstJson = toolPayload<{
        ok: boolean;
        release: {
          version: string;
          summary: { title?: string; notes?: string };
        };
      }>(first);
      expect(firstJson.ok).toBe(true);
      expect(firstJson.release.version).toBe("0.1.0");
      expect(firstJson.release.summary.title).toBe("Acme DS 首次发布");
      expect(firstJson.release.summary.notes).toContain("新增资产 1 项");

      await writeJson(path.join(dsDir, "tokens", "tokens.dtcg.json"), {
        ...DEFAULT_TOKENS,
        primitive: {
          ...DEFAULT_TOKENS.primitive,
          color: {
            ...DEFAULT_TOKENS.primitive.color,
            accent2: { $type: "color", $value: "#dc2626" },
          },
        },
      });
      const second = await client.callTool({
        name: "murasaki_ds_publish",
        arguments: {
          workspaceId: "ds-ws",
          dsId: "acme-ds",
          bump: "minor",
          title: "Custom title",
          notes: "Custom notes",
        },
      });
      const secondJson = toolPayload<{
        release: { version: string; summary: { title?: string; notes?: string } };
      }>(second);
      expect(secondJson.release.version).toBe("0.2.0");
      expect(secondJson.release.summary.title).toBe("Custom title");
      expect(secondJson.release.summary.notes).toBe("Custom notes");

      const inspectV1 = await client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "registry-ds", dsId: "acme-ds", version: "0.1.0" },
      });
      const inspectV1Json = toolPayload<{ version: string; snapshot: { assets: unknown[] } }>(
        inspectV1,
      );
      expect(inspectV1Json.version).toBe("0.1.0");
      expect(inspectV1Json.snapshot.assets).toHaveLength(1);

      const inspectLatest = await client.callTool({
        name: "murasaki_inspect",
        arguments: { kind: "registry-ds", dsId: "acme-ds" },
      });
      expect(toolPayload<{ version: string }>(inspectLatest).version).toBe("0.2.0");

      await writeMinimalDsDir(path.join(ws.sandboxPath, "design-systems", "beta-ds"), {
        id: "beta-ds",
        name: "Beta DS",
      });
      const ambiguous = await client.callTool({
        name: "murasaki_ds_publish",
        arguments: { workspaceId: "ds-ws", bump: "patch" },
      });
      expect(ambiguous.isError).toBe(true);
      const ambiguousJson = toolPayload<{ error: { code: string } }>(ambiguous);
      expect(ambiguousJson.error.code).toBe("AMBIGUOUS_DESIGN_SYSTEM");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
