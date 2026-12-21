import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { transform } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import {
  CommentService,
  DesignSystemRegistryService,
  MurasakiStateDb,
  PreviewRuntimeManager,
  WorkspaceAlreadyExistsError,
  WorkspaceService,
} from "../src/index.js";
import { getHeadSha } from "../src/infra/git-sandbox.js";

const tempDirs: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function makeTempDir(prefix = "murasaki-trash-test-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeMinimalDs(
  dir: string,
  input: { id: string; name: string; description?: string },
): Promise<void> {
  await writeJson(path.join(dir, "ds.json"), {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description ?? `${input.name} design system`,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(dir, "tokens", "tokens.dtcg.json"), {
    primitive: {
      color: {
        brand: { $type: "color", $value: "#2563eb" },
      },
    },
    semantic: {
      accent: { $type: "color", $value: "{primitive.color.brand}" },
    },
  });
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const manager = managersToCleanup.pop();
    if (manager) {
      await manager.stopAll().catch(() => undefined);
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("TC-20: Preset templates & workspace duplicate", () => {
  it("initializes pitch-deck/event-poster/saas-app presets with compile-ready frames and duplicates with an independent external Git store", async () => {
    const homeDir = await makeTempDir("murasaki-presets-");
    const workspaceService = new WorkspaceService({ homeDir });

    const presets = [
      {
        id: "preset-pitch-deck",
        template: "pitch-deck",
        name: "Pitch Deck Demo",
        frameCount: 4,
        targets: ["web-desktop"],
      },
      {
        id: "preset-event-poster",
        template: "event-poster",
        name: "Event Poster Demo",
        frameCount: 3,
        targets: ["web-desktop"],
      },
      {
        id: "preset-saas-app",
        template: "saas-app",
        name: "SaaS App Demo",
        frameCount: 2,
        targets: ["web-desktop", "ios-mobile"],
      },
    ] as const;

    for (const preset of presets) {
      const workspace = await workspaceService.init({
        id: preset.id,
        name: preset.name,
        template: preset.template,
      });
      expect(workspace.apps).toHaveLength(1);
      expect(workspace.apps[0]?.id).toBe("main");
      expect(workspace.apps[0]?.targets).toEqual([...preset.targets]);
      expect(existsSync(path.join(workspace.sandboxPath, ".git"))).toBe(false);
      expect(existsSync(path.join(homeDir, "git-stores", `${preset.id}.git`))).toBe(true);

      const canvas = JSON.parse(
        await readFile(path.join(workspace.sandboxPath, "canvas.json"), "utf8"),
      ) as {
        frames: Record<string, { file: string; export?: string }>;
      };
      const frameEntries = Object.values(canvas.frames);
      expect(frameEntries).toHaveLength(preset.frameCount);

      const uniqueFiles = new Set(frameEntries.map((frame) => frame.file));
      for (const relFile of uniqueFiles) {
        const absFile = path.join(workspace.sandboxPath, relFile);
        expect(existsSync(absFile)).toBe(true);
        const code = await readFile(absFile, "utf8");
        await expect(transform(code, { loader: "tsx", jsx: "automatic" })).resolves.toBeDefined();
        for (const frame of frameEntries.filter((entry) => entry.file === relFile)) {
          if (frame.export) {
            expect(code).toContain(`export function ${frame.export}`);
          }
        }
      }
    }

    // Duplicate copies working-tree files, creates its own workspace id and external Git store.
    const source = await workspaceService.inspect("preset-pitch-deck");
    const extraFile = path.join(source.sandboxPath, "apps", "main", "src", "pages", "Extra.tsx");
    await mkdir(path.dirname(extraFile), { recursive: true });
    await writeFile(extraFile, "export function Extra() { return <div>Extra</div>; }\n", "utf8");

    const copy = await workspaceService.duplicate("preset-pitch-deck");
    expect(copy.id).toBe("preset-pitch-deck-copy");
    expect(copy.name).toBe("Pitch Deck Demo Copy");
    expect(copy.sandboxPath).not.toBe(source.sandboxPath);
    expect(
      existsSync(path.join(copy.sandboxPath, "apps", "main", "src", "pages", "Extra.tsx")),
    ).toBe(true);
    expect(existsSync(path.join(copy.sandboxPath, ".git"))).toBe(false);

    const copyManifest = JSON.parse(
      await readFile(path.join(copy.sandboxPath, "workspace.json"), "utf8"),
    ) as { id: string; name: string };
    expect(copyManifest.id).toBe("preset-pitch-deck-copy");
    expect(copyManifest.name).toBe("Pitch Deck Demo Copy");
    expect(existsSync(path.join(homeDir, "git-stores", "preset-pitch-deck-copy.git"))).toBe(true);
    const copyHead = await getHeadSha(copy.sandboxPath);
    expect(copyHead).toMatch(/^[0-9a-f]{40}$/);
    expect(existsSync(path.join(homeDir, "runtime", "workspace-ds"))).toBe(false);

    const renamed = await workspaceService.rename("preset-pitch-deck", "Pitch Deck Renamed");
    expect(renamed.name).toBe("Pitch Deck Renamed");
    expect((await workspaceService.list()).map((entry) => entry.id).sort()).toEqual([
      "preset-event-poster",
      "preset-pitch-deck",
      "preset-pitch-deck-copy",
      "preset-saas-app",
    ]);
  });
});

describe("TC-20: Trash lifecycle & global Registry isolation", () => {
  it("trashes/restores, batch-cleans multiple workspaces, removes git-stores and SQLite residue while preserving global registry snapshots", async () => {
    const homeDir = await makeTempDir("murasaki-trash-");
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });

    const appOne = await workspaceService.init({ id: "app-one", name: "App One" });
    const globalSourceDir = path.join(appOne.sandboxPath, "design-systems", "ink-ui");
    await writeMinimalDs(globalSourceDir, { id: "ink-ui", name: "Ink UI" });
    const inkRelease = await registryService.publish({
      workspaceId: "app-one",
      dsId: "ink-ui",
      bump: "minor",
    });
    expect(inkRelease.version).toBe("0.1.0");
    await workspaceService.bindDesignSystem("app-one", "ink-ui", "0.1.0");

    await workspaceService.init({ id: "app-two", name: "App Two" });

    // Publish a local DS from app-one into the global registry; deleting the workspace must not remove it.
    const localPackDir = path.join(appOne.sandboxPath, "design-systems", "local-pack");
    await writeMinimalDs(localPackDir, { id: "local-pack", name: "Local Pack" });
    const localRelease = await workspaceService.publishLocalDesignSystem(
      "app-one",
      "local-pack",
      "minor",
    );
    expect(localRelease.version).toBe("0.1.0");

    // Persist a comment, an agent thread/message, and a handoff file to verify permanent-delete cleanup.
    const commentService = new CommentService({ homeDir, workspaceService });
    await commentService.create("app-one", {
      route: "/",
      anchor: { kind: "general" },
      body: "Check spacing",
    });
    commentService.close();

    const db = new MurasakiStateDb(homeDir);
    const thread = db.createThread({
      workspaceId: "app-one",
      activeAdapterId: "codex",
    });
    db.insertMessage({
      id: "m1",
      threadId: thread.id,
      seq: 1,
      role: "user",
      adapterId: "codex",
      text: "Hello",
      timestamp: new Date().toISOString(),
    });
    const handoffPath = await db.writeHandoffFile("app-one", "handoff");
    expect(existsSync(handoffPath)).toBe(true);
    db.close();

    // Trash one workspace -> moves atomically under .trash/workspaces/<id>.
    const trashed = await workspaceService.trash("app-one");
    expect(trashed.trashedAt).toBeTruthy();
    expect(trashed.sandboxPath).toBe(path.join(homeDir, ".trash", "workspaces", "app-one"));
    expect(existsSync(appOne.sandboxPath)).toBe(false);
    expect(existsSync(trashed.sandboxPath)).toBe(true);
    expect((await workspaceService.list()).map((entry) => entry.id)).toEqual(["app-two"]);
    expect((await workspaceService.list({ trashed: "trashed" })).map((entry) => entry.id)).toEqual([
      "app-one",
    ]);

    // Reusing an id that still exists in Trash is rejected with inTrash: true.
    await expect(
      workspaceService.init({ id: "app-one", name: "Duplicate While Trashed" }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof WorkspaceAlreadyExistsError &&
        (error.details as { inTrash?: boolean } | undefined)?.inTrash === true,
    );

    // Restore -> returns to active list and original path.
    const restored = await workspaceService.restore("app-one");
    expect(restored.trashedAt).toBeUndefined();
    expect(existsSync(appOne.sandboxPath)).toBe(true);
    expect((await workspaceService.list()).map((entry) => entry.id).sort()).toEqual([
      "app-one",
      "app-two",
    ]);

    // Batch move both workspaces to Trash.
    const batchTrashed = await Promise.all([
      workspaceService.trash("app-one"),
      workspaceService.trash("app-two"),
    ]);
    expect(batchTrashed.every((entry) => Boolean(entry.trashedAt))).toBe(true);
    expect(await workspaceService.list()).toHaveLength(0);
    expect(
      (await workspaceService.list({ trashed: "trashed" })).map((entry) => entry.id).sort(),
    ).toEqual(["app-one", "app-two"]);

    // Batch permanently delete -> workspace dirs, git-stores, handoffs, and SQLite data are cleaned.
    for (const id of ["app-one", "app-two"]) {
      const result = await workspaceService.deletePermanently(id);
      expect(result).toEqual({ id, deleted: true });
    }
    expect(await workspaceService.list({ trashed: "all" })).toHaveLength(0);
    for (const id of ["app-one", "app-two"]) {
      expect(existsSync(workspaceService.homeStore.getWorkspaceDir(id))).toBe(false);
      expect(existsSync(workspaceService.homeStore.getTrashedWorkspaceDir(id))).toBe(false);
      expect(existsSync(workspaceService.homeStore.getGitStoreDir(id))).toBe(false);
    }
    expect(existsSync(handoffPath)).toBe(false);

    const dbCheck = new MurasakiStateDb(homeDir);
    expect(dbCheck.listThreads("app-one")).toHaveLength(0);
    expect(dbCheck.listMessages(thread.id)).toHaveLength(0);
    expect(dbCheck.listCommentThreads("app-one")).toHaveLength(0);
    dbCheck.close();

    // Global immutable Registry snapshots are preserved untouched.
    expect(
      existsSync(
        path.join(
          registryService.homeStore.getRegistryDesignSystemVersionDir("ink-ui", "0.1.0"),
          "ds.json",
        ),
      ),
    ).toBe(true);
    expect(
      existsSync(
        path.join(
          registryService.homeStore.getRegistryDesignSystemVersionDir("local-pack", "0.1.0"),
          "ds.json",
        ),
      ),
    ).toBe(true);
  });

  it("stops only the targeted workspace preview servers via stopAllForWorkspace", async () => {
    const homeDir = await makeTempDir("murasaki-preview-stop-");
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "app-one", name: "App One" });
    await workspaceService.init({ id: "app-two", name: "App Two" });

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);

    await manager.start({ workspaceId: "app-one" });
    await manager.start({ workspaceId: "app-two" });

    const stopRes = await manager.stopAllForWorkspace("app-one");
    expect(stopRes.stoppedCount).toBeGreaterThanOrEqual(1);

    const remaining = (await manager.status()).filter((server) => server.alive);
    expect(remaining.some((server) => server.workspaceId === "app-one")).toBe(false);
    expect(remaining.some((server) => server.workspaceId === "app-two")).toBe(true);
  });
});
