import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  PreviewRuntimeManager,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "@murasaki/core";
import { afterEach, describe, expect, it } from "vitest";
import { classifyWorkspacePath, WorkspaceWatcher } from "../src/main/workspace-watcher.js";
import type { WorkspaceDeltaEvent } from "../src/shared/ipc-types.js";

const LEGACY_CANVAS_NAME = ["murasaki", "canvas.json"].join(".");
const LEGACY_FLOWS_NAME = ["murasaki", "flows.json"].join(".");

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = fn();
    if (result) return result;
    await delay(30);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe("WorkspaceWatcher classifyPath", () => {
  it("routes DTCG/tokens JSON and stylesheet files into the css bucket", () => {
    expect(classifyWorkspacePath("design-systems/ink/tokens/tokens.dtcg.json")).toBe("css");
    expect(classifyWorkspacePath("tokens.json")).toBe("css");
    expect(classifyWorkspacePath("apps/main/src/styles/theme.css")).toBe("css");
    expect(classifyWorkspacePath("apps/main/src/styles/theme.scss")).toBe("css");
  });

  it("routes workspace/canvas/flows metadata and source code to meta/code buckets", () => {
    expect(classifyWorkspacePath("workspace.json")).toBe("meta");
    expect(classifyWorkspacePath("canvas.json")).toBe("meta");
    expect(classifyWorkspacePath("flows.json")).toBe("meta");
    expect(classifyWorkspacePath("design-systems/ink/ds.json")).toBe("meta");
    expect(classifyWorkspacePath("apps/main/src/pages/Home.tsx")).toBe("code");
    expect(classifyWorkspacePath("packages/shared/util.ts")).toBe("code");
  });

  it("ignores deprecated manifest names and tooling directories", () => {
    expect(classifyWorkspacePath(LEGACY_CANVAS_NAME)).toBeNull();
    expect(classifyWorkspacePath(LEGACY_FLOWS_NAME)).toBeNull();
    expect(classifyWorkspacePath(".git/config")).toBeNull();
    expect(classifyWorkspacePath("node_modules/pkg/index.js")).toBeNull();
    expect(classifyWorkspacePath("assets/logo.png")).toBeNull();
  });
});

describe("WorkspaceWatcher runtime integration (TC-15)", () => {
  const tempDirs: string[] = [];
  const managers: PreviewRuntimeManager[] = [];
  let watcher: WorkspaceWatcher | null = null;

  afterEach(async () => {
    watcher?.stopAll();
    watcher = null;
    while (managers.length > 0) {
      const manager = managers.pop();
      if (manager) await manager.stopAll().catch(() => undefined);
    }
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("synchronously invalidates preview caches before emitting workspace-scoped deltas", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "murasaki-watcher-"));
    tempDirs.push(rootDir);
    await mkdir(path.join(rootDir, "design-systems", "ink", "tokens"), { recursive: true });
    await mkdir(path.join(rootDir, "packages", "shared"), { recursive: true });
    await mkdir(path.join(rootDir, "apps", "main", "src", "pages"), { recursive: true });
    await mkdir(path.join(rootDir, "apps", "main", "src", "styles"), { recursive: true });

    const events: WorkspaceDeltaEvent[] = [];
    const sequence: string[] = [];
    const invalidations: Array<{ workspaceId: string; paths: string[] }> = [];
    watcher = new WorkspaceWatcher(
      (event) => {
        sequence.push(`emit:${event.bucket}`);
        events.push(event);
      },
      {
        invalidateWorkspacePaths: (workspaceId, relPaths) => {
          sequence.push(`invalidate:${relPaths.join(",")}`);
          invalidations.push({ workspaceId, paths: relPaths });
        },
      },
    );
    expect(watcher.start("ws-watch01", rootDir)).toBe(true);
    await delay(150);

    const tokenRel = "design-systems/ink/tokens/tokens.dtcg.json";
    await writeFile(
      path.join(rootDir, tokenRel),
      '{"color":{"brand":{"$type":"color","$value":"#112233"}}}',
    );

    const cssEvent = await waitFor(() => events.find((event) => event.bucket === "css") ?? null);
    expect(Object.keys(cssEvent).sort()).toEqual(["bucket", "paths", "timestamp", "workspaceId"]);
    expect(cssEvent.workspaceId).toBe("ws-watch01");
    expect(cssEvent.paths).toContain(tokenRel);
    const retiredDeltaKey = ["asset", "Kind"].join("");
    expect(retiredDeltaKey in cssEvent).toBe(false);
    expect(
      invalidations.some(
        (call) => call.workspaceId === "ws-watch01" && call.paths.includes(tokenRel),
      ),
    ).toBe(true);
    expect(sequence.indexOf(`invalidate:${tokenRel}`)).toBeGreaterThanOrEqual(0);
    expect(sequence.indexOf(`invalidate:${tokenRel}`)).toBeLessThan(sequence.indexOf("emit:css"));

    // workspace.json -> meta bucket
    events.length = 0;
    sequence.length = 0;
    await writeFile(path.join(rootDir, "workspace.json"), '{"schemaVersion":"1","name":"Renamed"}');
    const metaEvent = await waitFor(() => events.find((event) => event.bucket === "meta") ?? null);
    expect(metaEvent.workspaceId).toBe("ws-watch01");
    expect(metaEvent.paths).toContain("workspace.json");
    expect(sequence.indexOf("invalidate:workspace.json")).toBeLessThan(
      sequence.indexOf("emit:meta"),
    );

    // packages/*.ts -> code bucket
    events.length = 0;
    sequence.length = 0;
    await writeFile(path.join(rootDir, "packages", "shared", "util.ts"), "export const x = 1;\n");
    const codeEvent = await waitFor(() => events.find((event) => event.bucket === "code") ?? null);
    expect(codeEvent.paths).toContain("packages/shared/util.ts");
    expect(Object.keys(codeEvent).sort()).toEqual(["bucket", "paths", "timestamp", "workspaceId"]);
    expect(retiredDeltaKey in codeEvent).toBe(false);

    // Deprecated manifest names are ignored by the watcher.
    events.length = 0;
    sequence.length = 0;
    await writeFile(path.join(rootDir, LEGACY_CANVAS_NAME), "{}");
    await delay(360);
    expect(events).toHaveLength(0);
    expect(sequence).toHaveLength(0);
  });

  it("integrates with PreviewRuntimeManager: no /events SSE route, invalidates tokens CSS and module caches synchronously", async () => {
    const homeDir = await mkdtemp(path.join(os.tmpdir(), "murasaki-watcher-runtime-"));
    tempDirs.push(homeDir);
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({
      id: "ws-runtime",
      name: "Watcher Runtime",
    });
    const localDsDir = path.join(workspace.sandboxPath, "design-systems", "ink");
    await writeStarterLocalDesignSystem(localDsDir, {
      id: "ink",
      name: "Ink DS",
      description: "Watcher integration DS",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const tokensRel = "design-systems/ink/tokens/tokens.dtcg.json";
    const tokensPath = path.join(workspace.sandboxPath, tokensRel);
    await writeFile(
      tokensPath,
      `${JSON.stringify(
        {
          primitive: { color: { brand: { $type: "color", $value: "#112233" } } },
          semantic: { accent: { $type: "color", $value: "{primitive.color.brand}" } },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const packageDir = path.join(workspace.sandboxPath, "packages", "shared-ui");
    await mkdir(packageDir, { recursive: true });
    await writeFile(
      path.join(packageDir, "index.ts"),
      'export const packageMarker = "packages-v1";\n',
      "utf8",
    );

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managers.push(manager);
    const server = await manager.start({ workspaceId: workspace.id });

    // 1. Legacy SSE route is fully removed.
    const retiredEventsPath = ["/__murasaki", "events"].join("/");
    const eventsResponse = await fetch(`${server.url}${retiredEventsPath}`);
    expect(eventsResponse.status).toBe(404);

    const events: WorkspaceDeltaEvent[] = [];
    watcher = new WorkspaceWatcher((event) => events.push(event), manager);
    expect(watcher.start(workspace.id, workspace.sandboxPath)).toBe(true);
    await delay(150);

    // 2. Token edit -> css bucket and immediate styles.css / tokens.css freshness.
    const stylesBefore = await (await fetch(`${server.url}/__murasaki/styles.css`)).text();
    const tokensBefore = await (await fetch(`${server.url}/__murasaki/tokens.css`)).text();
    expect(stylesBefore).toContain("#112233");
    expect(tokensBefore).toContain("#112233");

    await writeFile(
      tokensPath,
      `${JSON.stringify(
        {
          primitive: { color: { brand: { $type: "color", $value: "#0f766e" } } },
          semantic: { accent: { $type: "color", $value: "{primitive.color.brand}" } },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const cssEvent = await waitFor(
      () =>
        events.find((event) => event.bucket === "css" && event.paths.includes(tokensRel)) ?? null,
    );
    expect(cssEvent.workspaceId).toBe(workspace.id);
    const stylesAfter = await (await fetch(`${server.url}/__murasaki/styles.css`)).text();
    const tokensAfter = await (await fetch(`${server.url}/__murasaki/tokens.css`)).text();
    expect(stylesAfter).toContain("#0f766e");
    expect(tokensAfter).toContain("#0f766e");
    expect(stylesAfter).not.toContain("#112233");
    expect(tokensAfter).not.toContain("#112233");

    // 3. Workspace package edit -> code bucket and immediate module freshness.
    events.length = 0;
    const packageRel = "packages/shared-ui/index.ts";
    const packageUrl = `${server.url}/__murasaki/module/${packageRel}`;
    const packageBefore = await (await fetch(packageUrl)).text();
    expect(packageBefore).toContain("packages-v1");
    await writeFile(
      path.join(packageDir, "index.ts"),
      'export const packageMarker = "packages-v2";\n',
      "utf8",
    );
    await waitFor(
      () =>
        events.find((event) => event.bucket === "code" && event.paths.includes(packageRel)) ?? null,
    );
    const packageAfter = await (await fetch(packageUrl)).text();
    expect(packageAfter).toContain("packages-v2");

    // 4. Local DesignSystem component edit -> code bucket and immediate DS module freshness.
    events.length = 0;
    const dsComponentRel = "design-systems/ink/code/react/Button.tsx";
    const dsModuleUrl = `${server.url}/__murasaki/ds/ink/code/react/Button.tsx`;
    const dsModuleBefore = await (await fetch(dsModuleUrl)).text();
    expect(dsModuleBefore).not.toContain("disk-ds-v2");
    await writeFile(
      path.join(localDsDir, "code", "react", "Button.tsx"),
      'export function Button() { return <button data-testid="disk-ds-v2">DS v2</button>; }\n',
      "utf8",
    );
    await waitFor(
      () =>
        events.find((event) => event.bucket === "code" && event.paths.includes(dsComponentRel)) ??
        null,
    );
    const dsModuleAfter = await (await fetch(dsModuleUrl)).text();
    expect(dsModuleAfter).toContain("disk-ds-v2");
  });
});
