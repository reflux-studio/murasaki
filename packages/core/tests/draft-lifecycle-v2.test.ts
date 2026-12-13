import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AcpSessionEvent,
  AcpSessionManager,
  AgentAdapterRegistry,
  BASELINE_DRAFT_ID,
  DesignSystemService,
  DraftNotFoundError,
  DraftService,
  evaluateToolPermissionGuard,
  makeDesignSystemBaselineProjectId,
  ProjectService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);
const FAKE_ACP_AGENT = path.resolve(import.meta.dirname, "fixtures/fake-acp-agent.mjs");

const tempHomes: string[] = [];
const managers: AcpSessionManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-draft-v2-"));
  tempHomes.push(dir);
  return dir;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

afterEach(async () => {
  while (managers.length > 0) {
    const mgr = managers.pop();
    if (mgr) await mgr.disposeAll().catch(() => undefined);
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("ADR-0007 Independent Asset Drafts, Pure Finalize, Conflict Continue & 3-Mode Guard", () => {
  it("supports standalone Projects (no DS) and single-asset Draft squash finalize (1 Commit = 1 Tag) for both Project & DesignSystem", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    // 1. Standalone Project (PPT / blank project without any Design System)
    const standalone = await projectService.init({
      id: "deck-q4",
      name: "Q4 Keynote Deck",
    });
    expect(standalone.designSystems).toEqual([]);

    const projDraft = await draftService.openDraft({
      kind: "project",
      assetId: "deck-q4",
      id: "slides-v1",
      title: "Draft Q4 slides",
    });
    expect(existsSync(projDraft.worktreePath)).toBe(true);

    // Edit in draft worktree (baseline must stay clean)
    await mkdir(path.join(projDraft.worktreePath, "src", "pages"), { recursive: true });
    await writeFile(
      path.join(projDraft.worktreePath, "src", "pages", "Slide1.tsx"),
      "export function Slide1() { return <h1>Q4 Strategy</h1>; }\n",
      "utf8",
    );
    expect(existsSync(path.join(standalone.sandboxPath, "src", "pages", "Slide1.tsx"))).toBe(false);

    const beforeHead = await runGit(standalone.sandboxPath, ["rev-parse", "HEAD"]);
    const finalizedProj = await draftService.finalizeDraft({
      kind: "project",
      assetId: "deck-q4",
      draftId: "slides-v1",
      summary: "Finalize Q4 keynote",
    });
    expect(finalizedProj.status).toBe("finalized");
    if (finalizedProj.status !== "finalized") throw new Error("Expected finalized project");
    expect(finalizedProj.versionTag).toBe("v0.1.0");
    expect(existsSync(path.join(standalone.sandboxPath, "src", "pages", "Slide1.tsx"))).toBe(true);
    expect(existsSync(projDraft.worktreePath)).toBe(false);

    // Exactly 1 squash commit added on main
    const commitCountDelta = await runGit(standalone.sandboxPath, [
      "rev-list",
      "--count",
      `${beforeHead}..HEAD`,
    ]);
    expect(commitCountDelta).toBe("1");

    // Merged draft worktree + branch are removed cleanly
    await expect(
      draftService.requireActiveAssetDraft("project", "deck-q4", "slides-v1"),
    ).rejects.toBeInstanceOf(DraftNotFoundError);
    await expect(
      draftService.finalizeDraft({
        kind: "project",
        assetId: "deck-q4",
        draftId: "slides-v1",
      }),
    ).rejects.toBeInstanceOf(DraftNotFoundError);

    // 2. DesignSystem single-asset Draft -> 1 Commit + 1 Tag release on finalize
    const ds = await dsService.init({ id: "studio-ds", name: "Studio DS" });
    await dsService.release("studio-ds", { version: "0.1.0", notes: "Init" });

    const dsDraft = await draftService.openDraft({
      kind: "design-system",
      assetId: "studio-ds",
      id: "pill-variant",
      title: "Add pill variant",
    });
    const prevCommit = await runGit(ds.sandboxPath, ["rev-parse", "HEAD"]);
    const principlesPath = path.join(dsDraft.worktreePath, "foundation", "principles.md");
    const principlesRaw = await readFile(principlesPath, "utf8");
    await writeFile(
      principlesPath,
      `${principlesRaw}\n\n- Pill badges use crisp neutral borders.\n`,
      "utf8",
    );

    const finalizedDs = await draftService.finalizeDraft({
      kind: "design-system",
      assetId: "studio-ds",
      draftId: "pill-variant",
      summary: "Add pill token",
      bump: "minor",
    });
    expect(finalizedDs.status).toBe("finalized");
    if (finalizedDs.status !== "finalized") throw new Error("Expected finalized DS");
    expect(finalizedDs.versionTag).toBe("v0.2.0");
    expect(existsSync(dsDraft.worktreePath)).toBe(false);

    const dsCommitsDelta = await runGit(ds.sandboxPath, [
      "rev-list",
      "--count",
      `${prevCommit}..HEAD`,
    ]);
    expect(dsCommitsDelta).toBe("1");
    const versions = await draftService.listAssetVersions("design-system", "studio-ds");
    expect(versions.map((v) => v.version)).toEqual(["0.1.0", "0.2.0"]);
  });

  it("keeps main completely clean on merge conflict and completes via continueAfterConflict: true", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    const proj = await projectService.init({ id: "conflict-app", name: "Conflict App" });
    const draft = await draftService.openDraft({
      kind: "project",
      assetId: "conflict-app",
      id: "edit-readme",
      title: "Update notes",
    });

    // Advance main with conflicting edit on the same file
    await writeFile(path.join(proj.sandboxPath, "README.md"), "# Main version\nLine 1\n", "utf8");
    await runGit(proj.sandboxPath, ["add", "-A"]);
    await runGit(proj.sandboxPath, ["commit", "-m", "main edit"]);
    const mainHeadBefore = await runGit(proj.sandboxPath, ["rev-parse", "HEAD"]);

    // Edit same file in Draft worktree
    await writeFile(
      path.join(draft.worktreePath, "README.md"),
      "# Draft version\nLine 1\n",
      "utf8",
    );

    const conflictResult = await draftService.finalizeDraft({
      kind: "project",
      assetId: "conflict-app",
      draftId: "edit-readme",
      summary: "Merge notes",
    });
    expect(conflictResult.status).toBe("conflict");
    if (conflictResult.status !== "conflict") throw new Error("Expected conflict");
    expect(conflictResult.conflictedFiles).toContain("README.md");

    // Main branch MUST be untouched & clean!
    expect(await runGit(proj.sandboxPath, ["rev-parse", "HEAD"])).toBe(mainHeadBefore);
    expect(await runGit(proj.sandboxPath, ["status", "--porcelain"])).toBe("");

    // Resolve conflict inside Draft worktree and retry with continueAfterConflict: true
    await writeFile(
      path.join(draft.worktreePath, "README.md"),
      "# Merged Main + Draft version\nLine 1\n",
      "utf8",
    );
    await runGit(draft.worktreePath, ["add", "README.md"]);

    const resolvedResult = await draftService.finalizeDraft({
      kind: "project",
      assetId: "conflict-app",
      draftId: "edit-readme",
      summary: "Resolved merge notes",
      continueAfterConflict: true,
    });
    expect(resolvedResult.status).toBe("finalized");
    if (resolvedResult.status !== "finalized") throw new Error("Expected finalized after continue");
    expect(resolvedResult.versionTag).toBe("v0.1.0");
    expect(await readFile(path.join(proj.sandboxPath, "README.md"), "utf8")).toContain(
      "Merged Main + Draft version",
    );

    // continueAfterConflict: true MUST fail when there is no active merge in progress
    const bogusDraft = await draftService.openDraft({
      kind: "project",
      assetId: "conflict-app",
      id: "no-conflict-draft",
      title: "Bogus continue",
    });
    await writeFile(path.join(bogusDraft.worktreePath, "README.md"), "# Clean edit\n", "utf8");
    await expect(
      draftService.finalizeDraft({
        kind: "project",
        assetId: "conflict-app",
        draftId: bogusDraft.id,
        summary: "Attempt bypass",
        continueAfterConflict: true,
      }),
    ).rejects.toMatchObject({ code: "NO_MERGE_CONFLICT_IN_PROGRESS" });
  });

  it("enforces 3-mode permission policy (ask / supervised / auto) and highImpact inline approval gates", async () => {
    const allowedRoot = "/tmp/murasaki-worktree-demo";
    const insideFile = path.join(allowedRoot, "src/App.tsx");
    const outsideFile = "/tmp/outside-secret.txt";

    const fakeHome = "/tmp/murasaki-home-demo";

    // Baseline is strictly read-only under ALL modes
    for (const mode of ["ask", "supervised", "auto"] as const) {
      const dec = evaluateToolPermissionGuard(
        { title: "write file", kind: "edit", rawInput: { filePath: insideFile } },
        {
          permissionMode: mode,
          isBaseline: true,
          allowedWriteRoots: [],
          murasakiHomeDir: fakeHome,
        },
      );
      expect(dec.action).toBe("deny");
    }

    // Inside active Draft: ask denies, supervised prompts, auto allows
    expect(
      evaluateToolPermissionGuard(
        { title: "write file", kind: "edit", rawInput: { filePath: insideFile } },
        {
          permissionMode: "ask",
          isBaseline: false,
          allowedWriteRoots: [allowedRoot],
          murasakiHomeDir: fakeHome,
        },
      ).action,
    ).toBe("deny");
    expect(
      evaluateToolPermissionGuard(
        { title: "write file", kind: "edit", rawInput: { filePath: insideFile } },
        {
          permissionMode: "supervised",
          isBaseline: false,
          allowedWriteRoots: [allowedRoot],
          murasakiHomeDir: fakeHome,
        },
      ).action,
    ).toBe("prompt");
    expect(
      evaluateToolPermissionGuard(
        { title: "write file", kind: "edit", rawInput: { filePath: insideFile } },
        {
          permissionMode: "auto",
          isBaseline: false,
          allowedWriteRoots: [allowedRoot],
          murasakiHomeDir: fakeHome,
        },
      ).action,
    ).toBe("allow");

    // Path outside allowedWriteRoots is always denied
    expect(
      evaluateToolPermissionGuard(
        { title: "write escape", kind: "edit", rawInput: { filePath: outsideFile } },
        {
          permissionMode: "auto",
          isBaseline: false,
          allowedWriteRoots: [allowedRoot],
          murasakiHomeDir: fakeHome,
        },
      ).action,
    ).toBe("deny");

    // ACP session requestInlineApproval honors mode + highImpact
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "perm-ds", name: "Perm DS" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
    const draft = await draftService.openDraft({
      kind: "design-system",
      assetId: "perm-ds",
      id: "ds-polish",
      title: "Polish tokens",
    });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Test fake ACP",
    });

    const mgr = new AcpSessionManager({
      homeDir,
      draftService,
      designSystemService: dsService,
      projectService,
      defaultPermissionMode: "auto",
      adapterRegistry: registry,
    });
    managers.push(mgr);

    const dsProjId = makeDesignSystemBaselineProjectId("perm-ds");
    const snap = await mgr.ensureSession({
      projectId: dsProjId,
      draftId: draft.id,
      adapterId: "fake-acp",
    });
    expect(snap.permissionMode).toBe("auto");

    const foundKey = mgr.findActiveDraftKeyForAsset("design-system", "perm-ds", draft.id);
    expect(foundKey).toBe(snap.draftKey);

    // Low-impact auto-approves in auto mode
    const lowRes = await mgr.requestInlineApproval(snap.draftKey, {
      title: "Low impact op",
      highImpact: false,
    });
    expect(lowRes.approved).toBe(true);

    // High-impact still asks user via pendingPermissions even in auto mode!
    const permEvPromise = new Promise<Extract<AcpSessionEvent, { type: "permission_requested" }>>(
      (resolve) => {
        const unsub = mgr.onEvent((ev) => {
          if (ev.type === "permission_requested") {
            unsub();
            resolve(ev);
          }
        });
      },
    );
    const highPromise = mgr.requestInlineApproval(snap.draftKey, {
      title: "定稿合入正式版",
      highImpact: true,
    });
    const permEv = await permEvPromise;
    await mgr.resolvePermission(dsProjId, draft.id, permEv.permission.requestId, {
      optionId: "approve",
    });
    expect(await highPromise).toEqual({ approved: true });

    // Switching to ask denies inline approvals immediately; permanent workspace cwd stays unchanged
    await mgr.setPermissionMode(dsProjId, BASELINE_DRAFT_ID, "ask");
    const askSnap = mgr.getSessionSnapshot(dsProjId, draft.id);
    expect(askSnap?.cwd).toBe(dsService.homeStore.getDesignSystemWorkspaceDir("perm-ds"));
    expect(askSnap?.boundDraftId).toBe(draft.id);
    await mgr.setPermissionMode(dsProjId, draft.id, "ask");
    const askRes = await mgr.requestInlineApproval(snap.draftKey, {
      title: "Ask mode check",
      highImpact: false,
    });
    expect(askRes.approved).toBe(false);
  });

  it("auto-allows read-only Murasaki MCP calls and first-party mcp-elicitation while prompting external servers", () => {
    const policy = {
      permissionMode: "supervised" as const,
      allowedWriteRoots: ["/tmp/project"],
      murasakiHomeDir: "/tmp/murasaki-home",
      isBaseline: false,
    };

    expect(evaluateToolPermissionGuard({ title: "murasaki_inspect" }, policy)).toEqual({
      action: "allow",
    });
    expect(evaluateToolPermissionGuard({ title: "comment_list" }, policy)).toEqual({
      action: "allow",
    });
    expect(
      evaluateToolPermissionGuard({ title: "mcp__murasaki__murasaki_inspect" }, policy),
    ).toEqual({ action: "allow" });
    expect(
      evaluateToolPermissionGuard(
        {
          title: "Allow murasaki tool",
          kind: "mcp-elicitation",
          rawInput: { serverName: "murasaki", toolName: "murasaki_inspect" },
        },
        policy,
      ),
    ).toEqual({ action: "allow" });

    const externalRes = evaluateToolPermissionGuard(
      {
        title: "Allow third-party MCP",
        kind: "mcp-elicitation",
        rawInput: { serverName: "external-github", toolName: "list_issues" },
      },
      policy,
    );
    expect(externalRes.action).toBe("prompt");
  });

  it("preserves background running threads when creating or switching threads on the same workspace", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
    const proj = await projectService.init({ id: "concurrent-proj", name: "Concurrent Proj" });
    const draft = await draftService.openDraft({
      kind: "project",
      assetId: proj.id,
      id: "bg-threads",
      title: "Background Threads",
    });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Test fake ACP",
    });

    const mgr = new AcpSessionManager({
      homeDir,
      draftService,
      designSystemService: dsService,
      projectService,
      defaultPermissionMode: "supervised",
      adapterRegistry: registry,
    });
    managers.push(mgr);

    // Start a turn on Thread 1 that pauses waiting for user permission
    const permRequested = new Promise<Extract<AcpSessionEvent, { type: "permission_requested" }>>(
      (resolve) => {
        const unsub = mgr.onEvent((ev) => {
          if (ev.type === "permission_requested" && ev.draftKey === proj.id) {
            unsub();
            resolve(ev);
          }
        });
      },
    );
    const turn1Promise = mgr.sendPrompt("TRIGGER_PERMISSION", {
      projectId: proj.id,
      draftId: draft.id,
      adapterId: "fake-acp",
    });
    const permEv = await permRequested;
    const activeThread1Id = permEv.threadId ?? mgr.getSessionSnapshot(proj.id, draft.id)?.threadId;
    expect(activeThread1Id).toBeTruthy();

    // Create Thread 2 & run an independent prompt while Thread 1 stays alive in background
    const created2 = await mgr.createThread({
      projectId: proj.id,
      draftId: draft.id,
      adapterId: "fake-acp",
      title: "Side question",
    });
    expect(created2.snapshot).toBeNull();

    const turn2Res = await mgr.sendPrompt("Quick read-only question on thread 2", {
      projectId: proj.id,
      draftId: draft.id,
      adapterId: "fake-acp",
    });
    expect(turn2Res.queued).toBe(false);
    expect(turn2Res.message?.text).toBeTruthy();

    const thread2Snap = mgr.getSessionSnapshot(proj.id, draft.id);
    expect(thread2Snap?.threadId).not.toBe(activeThread1Id);
    expect((thread2Snap?.messages.length ?? 0) >= 2).toBe(true);

    // Thread 1 must still be running and reporting its pending permission in listThreads()
    const threads = await mgr.listThreads(proj.id, draft.id);
    const t1Summary = threads.find((th) => th.id === activeThread1Id);
    expect(t1Summary?.isRunning).toBe(true);
    expect(t1Summary?.pendingPermissionCount).toBe(1);

    // Switch back to Thread 1, approve the pending permission, and verify clean completion
    if (!activeThread1Id) throw new Error("Expected activeThread1Id");
    const switchedBack = await mgr.switchThread({
      projectId: proj.id,
      draftId: draft.id,
      threadId: activeThread1Id,
    });
    expect(switchedBack.snapshot?.threadId).toBe(activeThread1Id);
    expect(switchedBack.snapshot?.isRunning).toBe(true);
    expect(switchedBack.snapshot?.pendingPermissions).toHaveLength(1);

    const firstOpt = permEv.permission.options[0];
    if (!firstOpt) throw new Error("Expected permission option");
    await mgr.resolvePermission(proj.id, draft.id, permEv.permission.requestId, {
      optionId: firstOpt.optionId,
    });
    const turn1Done = await turn1Promise;
    expect(turn1Done.stopReason).toBe("end_turn");
    const thread1DoneSnap = mgr.getSessionSnapshot(proj.id, draft.id);
    expect(thread1DoneSnap?.isRunning).toBe(false);
    expect(thread1DoneSnap?.pendingPermissions).toHaveLength(0);

    // Finalizing the bound draft keeps the thread alive, clears boundDraftId, and records a system marker
    await draftService.finalizeDraft({
      kind: "project",
      assetId: proj.id,
      draftId: draft.id,
      summary: "Finalize bg threads",
    });
    await mgr.handleDraftLifecycle({
      action: "finalized",
      assetKind: "project",
      assetId: proj.id,
      draftId: draft.id,
      versionTag: "v0.1.0",
    });
    const afterFinalizeThreads = await mgr.listThreads(proj.id);
    const t1AfterFinalize = afterFinalizeThreads.find((th) => th.id === activeThread1Id);
    expect(t1AfterFinalize).toBeTruthy();
    expect(t1AfterFinalize?.boundDraftId).toBeNull();
    const switchedAgain = await mgr.switchThread({
      projectId: proj.id,
      threadId: activeThread1Id,
    });
    expect(
      switchedAgain.snapshot?.messages.some(
        (m) => m.markerKind === "draft_finalized" && m.markerMeta?.versionTag === "v0.1.0",
      ),
    ).toBe(true);
  });
});
