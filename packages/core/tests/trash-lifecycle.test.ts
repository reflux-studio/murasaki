import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  CommentService,
  DesignSystemAlreadyExistsError,
  DesignSystemService,
  DraftService,
  MurasakiStateDb,
  PreviewRuntimeManager,
  ProjectAlreadyExistsError,
  ProjectService,
  resolveWorkspaceDesignSystem,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-trash-test-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const manager = managersToCleanup.pop();
    if (manager) {
      await manager.stopAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Trash lifecycle & node_modules-style project-local DS decoupling", () => {
  it("installs project-local .murasaki/ds snapshot on init with clean git status and supports Project trash/restore/deletePermanently", async () => {
    const homeDir = await makeTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "crm-app",
      name: "CRM App",
      designSystemId: "acme-ds",
    });

    // Local DS snapshot lives under <projectWorkspace>/design-systems/<id>@<version>, keeping main/ git status spotless
    const localDsMarker = path.join(
      projectService.homeStore.getProjectDesignSystemsDir("crm-app"),
      "acme-ds@0.1.0",
      ".murasaki-store-ready",
    );
    expect(existsSync(localDsMarker)).toBe(true);
    const gitStatus = await execFileAsync("git", ["status", "--porcelain"], {
      cwd: proj.sandboxPath,
    });
    expect(gitStatus.stdout.trim()).toBe("");

    // Create a draft, SQLite agent thread + comment thread, and handoff file
    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("crm-app", {
      id: "req-11",
      title: "Drawer Edit",
    });
    expect(existsSync(draft.worktreePath)).toBe(true);

    const commentService = new CommentService({ homeDir, draftService });
    await commentService.create("crm-app", "req-11", {
      route: "/",
      anchor: { kind: "general" },
      body: "Check spacing",
    });

    const db = new MurasakiStateDb(homeDir);
    const thread = db.createThread({
      draftKey: "crm-app",
      projectId: "crm-app",
      draftId: "req-11",
      activeAdapterId: "codex",
    });
    db.insertMessage({
      id: "m1",
      draftKey: thread.id,
      seq: 1,
      role: "user",
      text: "Hello",
      timestamp: new Date().toISOString(),
    });
    const handoffPath = await db.writeHandoffFile("crm-app::req-11", "handoff");
    expect(existsSync(handoffPath)).toBe(true);
    db.close();

    // Trash project -> hidden from active list, visible in trashed list, worktree untouched
    const trashed = await projectService.trash("crm-app");
    expect(trashed.trashedAt).toBeTruthy();
    expect(await projectService.list()).toHaveLength(0);
    expect(await projectService.list({ trashed: "trashed" })).toHaveLength(1);
    expect(existsSync(draft.worktreePath)).toBe(true);

    // Creating project with same id while in Trash throws inTrash: true
    await expect(
      projectService.init({
        id: "crm-app",
        name: "Duplicate",
        designSystemId: "acme-ds",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ProjectAlreadyExistsError &&
        (err.details as { inTrash?: boolean } | undefined)?.inTrash === true,
    );

    // Restore project -> back in active list with drafts intact
    const restored = await projectService.restore("crm-app");
    expect(restored.trashedAt).toBeUndefined();
    expect(await projectService.list()).toHaveLength(1);
    expect((await draftService.list("crm-app")).drafts.map((d) => d.id)).toContain("req-11");

    // Re-trash and permanently delete -> zero disk or SQLite residue
    await projectService.trash("crm-app");
    const delRes = await projectService.deletePermanently("crm-app");
    expect(delRes.deleted).toBe(true);
    expect(await projectService.list({ trashed: "all" })).toHaveLength(0);
    expect(existsSync(proj.sandboxPath)).toBe(false);
    expect(existsSync(projectService.homeStore.getProjectWorkspaceDir("crm-app"))).toBe(false);
    expect(existsSync(projectService.homeStore.getProjectWorktreesDir("crm-app"))).toBe(false);
    expect(existsSync(handoffPath)).toBe(false);

    const dbCheck = new MurasakiStateDb(homeDir);
    expect(dbCheck.listThreads("crm-app")).toHaveLength(0);
    expect(dbCheck.listMessages(thread.id)).toHaveLength(0);
    expect(dbCheck.listCommentThreads("crm-app::req-11")).toHaveLength(0);
    dbCheck.close();
  });

  it("decouples DesignSystem trash & permanent delete via project-local snapshots and reports trashed/detached/missing status", async () => {
    const homeDir = await makeTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "core-ds", name: "Core DS" });
    await dsService.release("core-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "portal-app",
      name: "Portal App",
      designSystemId: "core-ds",
    });

    // 1. Trash DS -> Project still resolves components & tokens cleanly and exposes trashedUpstreams
    await dsService.trash("core-ds");
    expect(await dsService.list()).toHaveLength(0);
    expect(await dsService.list({ trashed: "trashed" })).toHaveLength(1);

    await expect(dsService.init({ id: "core-ds", name: "Dup" })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof DesignSystemAlreadyExistsError &&
        (err.details as { inTrash?: boolean } | undefined)?.inTrash === true,
    );

    const resolvedWhileTrashed = await resolveWorkspaceDesignSystem({
      workspaceDir: proj.sandboxPath,
      homeDir,
      designSystemService: dsService,
    });
    expect(resolvedWhileTrashed.trashedUpstreams).toHaveLength(1);
    expect(resolvedWhileTrashed.trashedUpstreams[0]?.id).toBe("core-ds");
    expect(resolvedWhileTrashed.upstreams[0]?.status).toBe("trashed");
    expect(resolvedWhileTrashed.components.length).toBeGreaterThan(0);

    // Restore DS -> active again
    await dsService.restore("core-ds");
    const resolvedRestored = await resolveWorkspaceDesignSystem({
      workspaceDir: proj.sandboxPath,
      homeDir,
      designSystemService: dsService,
    });
    expect(resolvedRestored.trashedUpstreams).toHaveLength(0);
    expect(resolvedRestored.upstreams[0]?.status).toBe("active");

    // 2. Permanently delete DS -> global DS repo & ~/.murasaki/store/ds/core-ds@* are completely wiped!
    await dsService.trash("core-ds");
    const dsDeleteRes = await dsService.deletePermanently("core-ds");
    expect(dsDeleteRes.deleted).toBe(true);
    expect(dsDeleteRes.removedStoreDirs).toContain("core-ds@0.1.0");
    expect(existsSync(dsService.homeStore.getDesignSystemSandboxDir("core-ds"))).toBe(false);
    expect(existsSync(dsService.homeStore.getDesignSystemStoreDir("core-ds", "0.1.0"))).toBe(false);

    // Bound Project STILL resolves 100% cleanly from its own .murasaki/ds/ snapshot as "detached"
    const resolvedDetached = await resolveWorkspaceDesignSystem({
      workspaceDir: proj.sandboxPath,
      homeDir,
      designSystemService: dsService,
    });
    expect(resolvedDetached.detachedUpstreams).toHaveLength(1);
    expect(resolvedDetached.missingUpstreams).toHaveLength(0);
    expect(resolvedDetached.upstreams[0]?.status).toBe("detached");
    expect(resolvedDetached.components.length).toBeGreaterThan(0);

    // Can re-create a fresh DS with the exact same ID without collision
    await dsService.init({ id: "core-ds", name: "Core DS Reborn" });
    await dsService.release("core-ds", { version: "0.1.0" });
    expect((await dsService.list()).map((d) => d.id)).toContain("core-ds");

    // 3. If both upstream DS and local .murasaki/ds/ are missing -> reports missingUpstreams (Media Offline)
    await dsService.deletePermanently("core-ds");
    await projectService.unbindDesignSystem("portal-app", "core-ds");
    expect(
      existsSync(
        path.join(
          projectService.homeStore.getProjectDesignSystemsDir("portal-app"),
          "core-ds@0.1.0",
        ),
      ),
    ).toBe(false);

    // Simulate missing ref in manifest when local snapshot was also deleted
    const proj2 = await projectService.init({ id: "orphan-app", name: "Orphan App" });
    const manifestPath = path.join(proj2.sandboxPath, "murasaki.project.json");
    const rawManifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    rawManifest.designSystems = [{ id: "ghost-ds", version: "1.0.0", tag: "v1.0.0" }];
    await import("node:fs/promises").then((fs) =>
      fs.writeFile(manifestPath, JSON.stringify(rawManifest, null, 2)),
    );

    const resolvedMissing = await resolveWorkspaceDesignSystem({
      workspaceDir: proj2.sandboxPath,
      homeDir,
      designSystemService: dsService,
    });
    expect(resolvedMissing.missingUpstreams).toEqual([
      { id: "ghost-ds", version: "1.0.0", tag: "v1.0.0" },
    ]);
  });

  it("stops only the targeted project's preview servers via stopAllForProject", async () => {
    const homeDir = await makeTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "ui-ds", name: "UI DS" });
    await dsService.release("ui-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "app-one", name: "App One", designSystemId: "ui-ds" });
    await projectService.init({ id: "app-two", name: "App Two", designSystemId: "ui-ds" });

    const draftService = new DraftService({ homeDir, projectService });
    await draftService.create("app-one", { id: "d1", title: "Draft 1" });

    const manager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    managersToCleanup.push(manager);

    await manager.start({ projectId: "app-one" });
    await manager.start({ projectId: "app-one", draftId: "d1" });
    await manager.start({ projectId: "app-two" });
    await manager.startDesignSystem({ designSystemId: "ui-ds" });

    const stopRes = await manager.stopAllForProject("app-one");
    expect(stopRes.stoppedCount).toBeGreaterThanOrEqual(2);

    const remaining = (await manager.status()).filter((s) => s.alive);
    expect(remaining.some((s) => s.projectId === "app-one")).toBe(false);
    expect(remaining.some((s) => s.projectId === "app-two")).toBe(true);
    expect(remaining.some((s) => s.kind === "design-system" && s.designSystemId === "ui-ds")).toBe(
      true,
    );
  });
});
