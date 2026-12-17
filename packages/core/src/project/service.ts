import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import type { DesignSystemDiff } from "../design-system/diff.js";
import {
  installProjectDesignSystemSnapshot,
  makeTreeWritableRecursive,
  type ResolvedWorkspaceDesignSystem,
  removeProjectDesignSystemSnapshots,
  resolveWorkspaceDesignSystem,
} from "../design-system/resolver.js";
import { DesignSystemService } from "../design-system/service.js";
import {
  InvalidProjectIdError,
  InvalidVersionError,
  ProjectAlreadyExistsError,
  ProjectNotFoundError,
  UnreleasedDesignSystemError,
} from "../errors.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { isEnoentError } from "../infra/fs-errors.js";
import {
  commitAll,
  exportTreeAtRef,
  getHeadSha,
  initRepo,
  registerExternalGitDir,
  resetMixed,
  unregisterExternalGitDir,
} from "../infra/git-sandbox.js";
import { MurasakiStateDb } from "../infra/state-db.js";
import { HomeStore, type TrashFilter } from "../registry/home-store.js";
import { exportStaticHtmlBundle } from "../runtime/static-exporter.js";
import { CanvasDocumentSchema, type TargetPlatform } from "../schemas/canvas.js";
import { type Ddr, DdrIndexSchema, type DesignSystemSnapshot } from "../schemas/design-system.js";
import {
  type AppConfig,
  AppConfigSchema,
  type DesignSystemRef,
  getProjectDesignSystemRefs,
  ProjectIdSchema,
  type ProjectManifest,
  ProjectManifestSchema,
} from "../schemas/project.js";
import { createAppStarterFiles, type ProjectTemplateId, writeStarterProject } from "./templates.js";

export interface ProjectFaultInjection {
  afterInitBeforeRegister?: () => Promise<void> | void;
  afterManifestBeforeCommit?: () => Promise<void> | void;
}

export interface ProjectServiceOptions {
  homeDir?: string;
  designSystemService?: DesignSystemService;
  faultInjection?: ProjectFaultInjection;
}

export interface InitProjectInput {
  id: string;
  name: string;
  description?: string;
  /** Optional single primary DesignSystem id (can be omitted for standalone 0-1 projects). */
  designSystemId?: string;
  designSystemVersion?: string;
  /** Optional list of external DesignSystem packages to reference (multi-DS fusion). */
  designSystems?: Array<{ id: string; version?: string }>;
  /** Optional curated starter template (defaults to "blank"). */
  template?: ProjectTemplateId;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  sandboxPath: string;
  runtime: "murasaki-ui-sdk";
  designSystems: DesignSystemRef[];
  apps: AppConfig[];
  hasLocalDesignSystem: boolean;
  frameCount?: number;
  previewDataUrl?: string;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
}

export interface CreateAppInput {
  id?: string;
  name: string;
  targets?: TargetPlatform[];
  designSystems?: string[];
}

export interface UpdateAppInput {
  name?: string;
  targets?: TargetPlatform[];
  designSystems?: string[];
}

export interface AppMutationResult {
  projectId: string;
  app: AppConfig;
  apps: AppConfig[];
}

export interface DeleteAppResult {
  projectId: string;
  deletedAppId: string;
  apps: AppConfig[];
}

async function computeProjectUpdatedAt(sandboxPath: string, fallbackIso: string): Promise<string> {
  let latestMs = Date.parse(fallbackIso);
  if (Number.isNaN(latestMs)) latestMs = 0;
  const candidates = [
    sandboxPath,
    path.join(sandboxPath, "workspace.json"),
    path.join(sandboxPath, "canvas.json"),
    path.join(sandboxPath, "apps"),
    path.join(sandboxPath, "packages"),
    path.join(sandboxPath, "design-systems"),
  ];
  await Promise.all(
    candidates.map(async (target) => {
      try {
        const info = await stat(target);
        if (info.mtimeMs > latestMs) latestMs = info.mtimeMs;
      } catch (error) {
        if (!isEnoentError(error)) throw error;
      }
    }),
  );
  return latestMs > 0 ? new Date(latestMs).toISOString() : fallbackIso;
}

export interface ProjectInspection {
  manifest: ProjectManifest;
  sandboxPath: string;
  pages: string[];
  designSystemSnapshot: DesignSystemSnapshot;
  resolvedDesignSystem: ResolvedWorkspaceDesignSystem;
  localDdrs: Ddr[];
}

export interface ProjectUpgradePreview {
  projectId: string;
  designSystemId: string;
  currentVersion: string;
  targetVersion: string;
  diff: DesignSystemDiff;
  affectedPages: Array<{ page: string; reasons: string[] }>;
}

export interface ProjectUpgradeResult {
  projectId: string;
  designSystemId: string;
  fromVersion: string;
  toVersion: string;
  commitSha: string;
}

export interface ExportProjectResult {
  projectId: string;
  outputDir: string;
  exportedFiles: string[];
  handoffPath: string;
}

async function listPageFiles(sandboxPath: string): Promise<string[]> {
  const appsDir = path.join(sandboxPath, "apps");
  if (!existsSync(appsDir)) {
    return [];
  }
  const appEntries = await readdir(appsDir, { withFileTypes: true });
  const files: string[] = [];
  for (const appEntry of appEntries) {
    if (!appEntry.isDirectory() || appEntry.name.startsWith(".")) continue;
    const pagesDir = path.join(appsDir, appEntry.name, "src", "pages");
    if (!existsSync(pagesDir)) continue;
    const entries = await readdir(pagesDir);
    for (const name of entries) {
      if (name.endsWith(".tsx") || name.endsWith(".jsx")) {
        files.push(`apps/${appEntry.name}/src/pages/${name}`);
      }
    }
  }
  return files.sort();
}

async function hasLocalDesignSystemsDir(sandboxPath: string): Promise<boolean> {
  const dsRoot = path.join(sandboxPath, "design-systems");
  if (!existsSync(dsRoot)) return false;
  try {
    const entries = await readdir(dsRoot, { withFileTypes: true });
    return entries.some((e) => e.isDirectory() && !e.name.startsWith("."));
  } catch {
    return false;
  }
}

/**
 * Core service owning isolated pure-UI Project sandboxes, npm-style out-of-tree DesignSystem
 * package references (`designSystems`), zero-conflict upgrades, and static HTML export.
 */
export class ProjectService {
  readonly homeStore: HomeStore;
  readonly designSystemService: DesignSystemService;
  private readonly faultInjection?: ProjectFaultInjection;

  constructor(options: ProjectServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.faultInjection = options.faultInjection;
  }

  private ensureExternalGitRegistered(id: string, sandboxPath: string): string {
    const gitDir = this.homeStore.getGitStoreDir("project", id);
    if (existsSync(gitDir) && !existsSync(path.join(sandboxPath, ".git"))) {
      registerExternalGitDir(sandboxPath, gitDir);
    }
    return gitDir;
  }

  async requireProjectEntry(id: string, options: { allowTrashed?: boolean } = {}) {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry || !existsSync(entry.sandboxPath) || (!options.allowTrashed && entry.trashedAt)) {
      throw new ProjectNotFoundError(id);
    }
    this.ensureExternalGitRegistered(id, entry.sandboxPath);
    return entry;
  }

  async readManifest(sandboxPath: string): Promise<ProjectManifest> {
    const raw = await readJsonFile(path.join(sandboxPath, "workspace.json"));
    return ProjectManifestSchema.parse(raw);
  }

  private async resolveAndMaterializeRef(
    dsId: string,
    explicitVersion?: string,
  ): Promise<DesignSystemRef> {
    const dsInspectCurrent = await this.designSystemService.inspect(dsId);
    const targetVersion = explicitVersion ?? dsInspectCurrent.snapshot.manifest.currentVersion;
    if (!targetVersion) {
      throw new UnreleasedDesignSystemError(dsId);
    }
    const pinned = await this.designSystemService.inspect(dsId, { version: targetVersion });
    const resolvedVersion = pinned.version ?? targetVersion;
    const resolvedTag = pinned.tag ?? `v${resolvedVersion}`;
    await this.designSystemService.ensureMaterializedRelease(dsId, resolvedVersion);
    return {
      id: dsId,
      version: resolvedVersion,
      tag: resolvedTag,
    };
  }

  async init(input: InitProjectInput): Promise<ProjectSummary> {
    const idCheck = ProjectIdSchema.safeParse(input.id);
    if (!idCheck.success) {
      throw new InvalidProjectIdError(input.id);
    }

    const id = idCheck.data;
    const existing = await this.homeStore.getProjectEntry(id);
    const workspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    const sandboxPath = this.homeStore.getProjectSandboxDir(id);
    if (existing || existsSync(workspaceDir)) {
      throw new ProjectAlreadyExistsError(id, { inTrash: Boolean(existing?.trashedAt) });
    }

    const requestedList: Array<{ id: string; version?: string }> =
      input.designSystems && input.designSystems.length > 0
        ? input.designSystems
        : input.designSystemId
          ? [{ id: input.designSystemId, version: input.designSystemVersion }]
          : [];

    const refs: DesignSystemRef[] = [];
    for (const req of requestedList) {
      if (refs.some((r) => r.id === req.id)) continue;
      refs.push(await this.resolveAndMaterializeRef(req.id, req.version));
    }

    const createdAt = new Date().toISOString();
    const description = input.description?.trim() ?? "";
    const primary = refs[0];

    try {
      await mkdir(sandboxPath, { recursive: true });
      await writeStarterProject(sandboxPath, {
        id,
        name: input.name,
        description,
        createdAt,
        designSystems: refs,
        template: input.template,
      });

      const projectDsRoot = this.homeStore.getProjectDesignSystemsDir(id);
      for (const ref of refs) {
        const storeDir = this.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
        await installProjectDesignSystemSnapshot(projectDsRoot, storeDir, ref.id, ref.version);
      }

      const gitDir = this.homeStore.getGitStoreDir("project", id);
      await initRepo(sandboxPath, { gitDir });
      await commitAll(sandboxPath, "milestone: 初始化项目模板");
      await this.faultInjection?.afterInitBeforeRegister?.();

      const createdManifest = await this.readManifest(sandboxPath);
      void primary;
      return {
        id,
        name: input.name,
        description,
        sandboxPath,
        runtime: "murasaki-ui-sdk",
        designSystems: refs,
        apps: createdManifest.apps,
        hasLocalDesignSystem: false,
        createdAt,
        updatedAt: createdAt,
      };
    } catch (error) {
      await rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async readSummaryFromEntry(entry: {
    id: string;
    name: string;
    sandboxPath: string;
    designSystemId: string;
    designSystemVersion: string;
    createdAt: string;
    trashedAt?: string;
  }): Promise<ProjectSummary> {
    try {
      const manifest = await this.readManifest(entry.sandboxPath);
      const refs = getProjectDesignSystemRefs(manifest);

      let frameCount = 0;
      const canvasPath = path.join(entry.sandboxPath, "canvas.json");
      if (existsSync(canvasPath)) {
        const canvasRaw = await readFile(canvasPath, "utf8");
        const parsedCanvas = JSON.parse(canvasRaw) as { frames?: Record<string, unknown> };
        if (parsedCanvas?.frames && typeof parsedCanvas.frames === "object") {
          frameCount = Object.keys(parsedCanvas.frames).length;
        }
      }

      let previewDataUrl: string | undefined;
      const previewPath = this.homeStore.getProjectPreviewPath(entry.id);
      if (existsSync(previewPath)) {
        const buf = await readFile(previewPath);
        if (buf.byteLength > 0 && buf.byteLength <= 512 * 1024) {
          previewDataUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
        }
      }

      const updatedAt = await computeProjectUpdatedAt(entry.sandboxPath, manifest.createdAt);

      return {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        sandboxPath: entry.sandboxPath,
        runtime: manifest.runtime ?? "murasaki-ui-sdk",
        designSystems: refs,
        apps: manifest.apps,
        hasLocalDesignSystem: await hasLocalDesignSystemsDir(entry.sandboxPath),
        frameCount,
        ...(previewDataUrl ? { previewDataUrl } : {}),
        createdAt: manifest.createdAt,
        updatedAt,
        ...(entry.trashedAt ? { trashedAt: entry.trashedAt } : {}),
      };
    } catch (error) {
      if (!entry.trashedAt) {
        throw error;
      }
      const fallbackRef: DesignSystemRef | undefined =
        entry.designSystemId && entry.designSystemId !== "none"
          ? {
              id: entry.designSystemId,
              version: entry.designSystemVersion,
              tag: `v${entry.designSystemVersion}`,
            }
          : undefined;
      return {
        id: entry.id,
        name: entry.name,
        description: "",
        sandboxPath: entry.sandboxPath,
        runtime: "murasaki-ui-sdk",
        designSystems: fallbackRef ? [fallbackRef] : [],
        apps: [],
        hasLocalDesignSystem: false,
        frameCount: 0,
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
        trashedAt: entry.trashedAt,
      };
    }
  }

  private async allocateCopyId(sourceId: string, explicitId?: string): Promise<string> {
    if (explicitId) {
      const check = ProjectIdSchema.safeParse(explicitId);
      if (!check.success) {
        throw new InvalidProjectIdError(explicitId);
      }
      const existing = await this.homeStore.getProjectEntry(check.data);
      const wsDir = this.homeStore.getProjectWorkspaceDir(check.data);
      if (existing || existsSync(wsDir)) {
        throw new ProjectAlreadyExistsError(check.data, { inTrash: Boolean(existing?.trashedAt) });
      }
      return check.data;
    }

    const base = `${sourceId}-copy`.slice(0, 56).replace(/-+$/, "");
    for (let i = 1; i <= 99; i += 1) {
      const candidate = i === 1 ? base : `${base}-${i}`.slice(0, 64);
      const check = ProjectIdSchema.safeParse(candidate);
      if (!check.success) continue;
      const existing = await this.homeStore.getProjectEntry(check.data);
      const wsDir = this.homeStore.getProjectWorkspaceDir(check.data);
      if (!existing && !existsSync(wsDir)) {
        return check.data;
      }
    }
    throw new ProjectAlreadyExistsError(`${sourceId}-copy`);
  }

  async rename(id: string, nextName: string): Promise<ProjectSummary> {
    const trimmed = nextName.trim();
    if (!trimmed) {
      throw new InvalidProjectIdError("Project name cannot be empty.");
    }
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const updatedManifest: ProjectManifest = {
      ...manifest,
      name: trimmed,
    };
    await writeJsonAtomic(manifestPath, updatedManifest);
    return this.readSummaryFromEntry({ ...entry, name: trimmed });
  }

  async duplicate(
    sourceId: string,
    input?: { id?: string; name?: string; fromRef?: string },
  ): Promise<ProjectSummary> {
    const sourceEntry = await this.requireProjectEntry(sourceId);
    const sourceManifest = await this.readManifest(sourceEntry.sandboxPath);
    const newId = await this.allocateCopyId(sourceId, input?.id);
    const newName = input?.name?.trim() || `${sourceManifest.name} Copy`;
    const sourceWorkspaceDir = this.homeStore.getProjectWorkspaceDir(sourceId);
    const newWorkspaceDir = this.homeStore.getProjectWorkspaceDir(newId);
    const newSandboxPath = this.homeStore.getProjectSandboxDir(newId);
    const createdAt = new Date().toISOString();

    try {
      await mkdir(newSandboxPath, { recursive: true });
      if (input?.fromRef) {
        await exportTreeAtRef(sourceEntry.sandboxPath, input.fromRef, newSandboxPath);
      } else {
        const excluded = new Set([".git", "node_modules", "dist"]);
        const entries = await readdir(sourceEntry.sandboxPath);
        for (const item of entries) {
          if (excluded.has(item)) continue;
          await cp(path.join(sourceEntry.sandboxPath, item), path.join(newSandboxPath, item), {
            recursive: true,
          });
        }
      }

      // Clean generated .murasaki/dist and .murasaki/.entries if present
      await rm(path.join(newSandboxPath, ".murasaki", "dist"), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      await rm(path.join(newSandboxPath, ".murasaki", ".entries"), {
        recursive: true,
        force: true,
      }).catch(() => undefined);

      const sourceDsDir = this.homeStore.getProjectDesignSystemsDir(sourceId);
      if (existsSync(sourceDsDir)) {
        await cp(sourceDsDir, this.homeStore.getProjectDesignSystemsDir(newId), {
          recursive: true,
        });
      }

      void sourceWorkspaceDir;
      const sourcePreview = this.homeStore.getProjectPreviewPath(sourceId);
      if (existsSync(sourcePreview)) {
        const targetPreview = this.homeStore.getProjectPreviewPath(newId);
        await mkdir(path.dirname(targetPreview), { recursive: true });
        await cp(sourcePreview, targetPreview);
      }

      const nextManifest: ProjectManifest = {
        ...sourceManifest,
        id: newId,
        name: newName,
        createdAt,
      };
      await writeJsonAtomic(path.join(newSandboxPath, "workspace.json"), nextManifest);

      const newGitDir = this.homeStore.getGitStoreDir("project", newId);
      await initRepo(newSandboxPath, { gitDir: newGitDir });
      await commitAll(newSandboxPath, `milestone: 从「${sourceManifest.name}」创建副本`);

      const refs = getProjectDesignSystemRefs(nextManifest);
      const primary = refs[0];
      return this.readSummaryFromEntry({
        id: newId,
        name: newName,
        sandboxPath: newSandboxPath,
        designSystemId: primary?.id ?? "none",
        designSystemVersion: primary?.version ?? "0.0.0",
        createdAt,
      });
    } catch (error) {
      await rm(newWorkspaceDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async list(options: { trashed?: TrashFilter } = {}): Promise<ProjectSummary[]> {
    const entries = await this.homeStore.listProjectEntries({ trashed: options.trashed });
    const results: ProjectSummary[] = [];

    for (const entry of entries) {
      results.push(await this.readSummaryFromEntry(entry));
    }

    results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return results;
  }

  async trash(id: string): Promise<ProjectSummary> {
    const updated = await this.homeStore.moveProjectToTrash(id);
    if (!updated) {
      throw new ProjectNotFoundError(id);
    }
    return this.readSummaryFromEntry(updated);
  }

  async restore(id: string): Promise<ProjectSummary> {
    const updated = await this.homeStore.restoreProjectFromTrash(id);
    if (!updated) {
      throw new ProjectNotFoundError(id);
    }
    return this.readSummaryFromEntry(updated);
  }

  async deletePermanently(id: string): Promise<{ id: string; deleted: boolean }> {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry) {
      throw new ProjectNotFoundError(id);
    }

    const activeWorkspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    const trashWorkspaceDir = this.homeStore.getTrashedProjectWorkspaceDir(id);
    unregisterExternalGitDir(entry.sandboxPath);
    const externalGitDir = this.homeStore.getGitStoreDir("project", id);
    const targets = Array.from(
      new Set([
        activeWorkspaceDir,
        trashWorkspaceDir,
        entry.sandboxPath,
        this.homeStore.getProjectDesignSystemsDir(id),
        this.homeStore.getProjectPreviewPath(id),
        this.homeStore.getProjectCapturesDir(id),
        externalGitDir,
      ]),
    );

    for (const target of targets) {
      if (existsSync(target)) {
        await makeTreeWritableRecursive(target).catch(() => undefined);
        await rm(target, { recursive: true, force: true });
      }
    }

    const handoffsDir = this.homeStore.getHandoffsDir();
    if (existsSync(handoffsDir)) {
      const files = await readdir(handoffsDir);
      for (const file of files) {
        if (file.startsWith(`${id}__`)) {
          await rm(path.join(handoffsDir, file), { force: true });
        }
      }
    }

    const stateDbPath = this.homeStore.getStateDbPath();
    if (existsSync(stateDbPath)) {
      const stateDb = new MurasakiStateDb(this.homeStore.homeDir);
      try {
        stateDb.deleteProjectData(id);
      } finally {
        stateDb.close();
      }
    }

    return { id, deleted: true };
  }

  async inspect(id: string, targetDirOverride?: string): Promise<ProjectInspection> {
    const entry = await this.requireProjectEntry(id);
    const rootDir = targetDirOverride ?? entry.sandboxPath;
    const manifest = await this.readManifest(rootDir);
    const pages = await listPageFiles(rootDir);
    const resolvedDesignSystem = await resolveWorkspaceDesignSystem({
      workspaceDir: rootDir,
      homeDir: this.homeStore.homeDir,
      designSystemService: this.designSystemService,
    });
    const ddrPath = path.join(rootDir, ".murasaki", "ddr.json");
    const localDdrs = existsSync(ddrPath)
      ? DdrIndexSchema.parse(await readJsonFile(ddrPath)).ddrs
      : [];
    return {
      manifest,
      sandboxPath: rootDir,
      pages,
      designSystemSnapshot: resolvedDesignSystem.snapshot,
      resolvedDesignSystem,
      localDdrs,
    };
  }

  async inspectResolvedDesignSystem(
    id: string,
    targetDirOverride?: string,
  ): Promise<ResolvedWorkspaceDesignSystem> {
    const entry = await this.requireProjectEntry(id);
    const rootDir = targetDirOverride ?? entry.sandboxPath;
    return resolveWorkspaceDesignSystem({
      workspaceDir: rootDir,
      homeDir: this.homeStore.homeDir,
      designSystemService: this.designSystemService,
    });
  }

  /**
   * Bind or update an external DesignSystem reference in `workspace.json` (zero file copy).
   */
  async bindDesignSystem(
    id: string,
    designSystemId: string,
    version?: string,
  ): Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const ref = await this.resolveAndMaterializeRef(designSystemId, version);
    const existingRefs = getProjectDesignSystemRefs(manifest);
    const nextRefs = [...existingRefs.filter((r) => r.id !== designSystemId), ref];
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystems: nextRefs,
    };

    const projectDsRoot = this.homeStore.getProjectDesignSystemsDir(id);
    await writeJsonAtomic(manifestPath, nextManifest);
    const storeDir = this.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
    await installProjectDesignSystemSnapshot(projectDsRoot, storeDir, ref.id, ref.version);
    const commitSha = await commitAll(
      entry.sandboxPath,
      `chore: bind design system ${ref.id}@${ref.version}`,
    );
    return { projectId: id, designSystems: nextRefs, commitSha };
  }

  /**
   * Unbind an external DesignSystem reference from `workspace.json` and strip its ID from all `apps[].designSystems`.
   */
  async unbindDesignSystem(
    id: string,
    designSystemId: string,
  ): Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const nextRefs = getProjectDesignSystemRefs(manifest).filter((r) => r.id !== designSystemId);
    const nextApps = manifest.apps.map((app) => ({
      ...app,
      designSystems: app.designSystems.filter((dsId) => dsId !== designSystemId),
    }));
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystems: nextRefs,
      apps: nextApps,
    };

    const projectDsRoot = this.homeStore.getProjectDesignSystemsDir(id);
    await writeJsonAtomic(manifestPath, nextManifest);
    await removeProjectDesignSystemSnapshots(projectDsRoot, designSystemId);
    const commitSha = await commitAll(
      entry.sandboxPath,
      `chore: unbind design system ${designSystemId}`,
    );
    return { projectId: id, designSystems: nextRefs, commitSha };
  }

  async createApp(projectId: string, input: CreateAppInput): Promise<AppMutationResult> {
    const entry = await this.requireProjectEntry(projectId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error("App name cannot be empty.");
    }

    let appId = input.id?.trim().toLowerCase();
    if (!appId) {
      const slug = trimmedName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32);
      const base = slug && /^[a-z0-9]/.test(slug) ? slug : "app";
      let candidate = base;
      let idx = 2;
      while (manifest.apps.some((a) => a.id === candidate)) {
        candidate = `${base}-${idx}`;
        idx += 1;
      }
      appId = candidate;
    }

    const parsedApp = AppConfigSchema.parse({
      id: appId,
      name: trimmedName,
      targets: input.targets && input.targets.length > 0 ? input.targets : ["web-desktop"],
      designSystems: input.designSystems ?? [],
    });

    if (manifest.apps.some((a) => a.id === parsedApp.id)) {
      throw new Error(`App "${parsedApp.id}" already exists in project "${projectId}".`);
    }

    const starterFiles = createAppStarterFiles(parsedApp.name);
    await Promise.all(
      Object.entries(starterFiles).map(([rel, content]) =>
        writeFileAtomic(path.join(entry.sandboxPath, "apps", parsedApp.id, rel), content),
      ),
    );

    const nextApps = [...manifest.apps, parsedApp];
    const nextManifest: ProjectManifest = {
      ...manifest,
      apps: nextApps,
    };
    await writeJsonAtomic(manifestPath, nextManifest);
    return { projectId, app: parsedApp, apps: nextApps };
  }

  async updateApp(
    projectId: string,
    appId: string,
    patch: UpdateAppInput,
  ): Promise<AppMutationResult> {
    const entry = await this.requireProjectEntry(projectId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const idx = manifest.apps.findIndex((a) => a.id === appId);
    if (idx === -1) {
      throw new Error(`App "${appId}" not found in project "${projectId}".`);
    }

    const existing = manifest.apps[idx];
    if (!existing) {
      throw new Error(`App "${appId}" not found in project "${projectId}".`);
    }
    const updated = AppConfigSchema.parse({
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.targets !== undefined ? { targets: patch.targets } : {}),
      ...(patch.designSystems !== undefined
        ? { designSystems: Array.from(new Set(patch.designSystems)) }
        : {}),
    });

    const nextApps = manifest.apps.map((a, i) => (i === idx ? updated : a));
    const nextManifest: ProjectManifest = {
      ...manifest,
      apps: nextApps,
    };
    await writeJsonAtomic(manifestPath, nextManifest);
    return { projectId, app: updated, apps: nextApps };
  }

  async deleteApp(projectId: string, appId: string): Promise<DeleteAppResult> {
    const entry = await this.requireProjectEntry(projectId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    if (manifest.apps.length <= 1) {
      throw new Error("Cannot delete the last remaining app in a project.");
    }
    if (!manifest.apps.some((a) => a.id === appId)) {
      throw new Error(`App "${appId}" not found in project "${projectId}".`);
    }

    const nextApps = manifest.apps.filter((a) => a.id !== appId);
    const nextManifest: ProjectManifest = {
      ...manifest,
      apps: nextApps,
    };
    await writeJsonAtomic(manifestPath, nextManifest);

    const canvasPath = path.join(entry.sandboxPath, "canvas.json");
    if (existsSync(canvasPath)) {
      const rawCanvas = await readJsonFile(canvasPath);
      const canvas = CanvasDocumentSchema.parse(rawCanvas);
      let mutated = false;
      const nextPages = canvas.pages.map((p) => {
        if (p.appId === appId) {
          mutated = true;
          const { appId: _removed, ...rest } = p;
          return rest;
        }
        return p;
      });
      const nextFrames = Object.fromEntries(
        Object.entries(canvas.frames).map(([fid, frame]) => {
          if (frame.appId === appId) {
            mutated = true;
            const { appId: _removed, ...rest } = frame;
            return [fid, rest];
          }
          return [fid, frame];
        }),
      );
      if (mutated) {
        await writeJsonAtomic(canvasPath, {
          ...canvas,
          pages: nextPages,
          frames: nextFrames,
        });
      }
    }

    return { projectId, deletedAppId: appId, apps: nextApps };
  }

  async previewUpgrade(
    id: string,
    targetVersion: string,
    designSystemId?: string,
  ): Promise<ProjectUpgradePreview> {
    const entry = await this.requireProjectEntry(id);
    const manifest = await this.readManifest(entry.sandboxPath);
    const refs = getProjectDesignSystemRefs(manifest);
    const currentRef = designSystemId ? refs.find((r) => r.id === designSystemId) : refs[0];
    if (!currentRef) {
      throw new InvalidVersionError(
        `Project "${id}" does not reference DesignSystem "${designSystemId ?? "default"}".`,
      );
    }

    const normalizedTarget = semver.valid(targetVersion);
    if (!normalizedTarget) {
      throw new InvalidVersionError(`Invalid SemVer version "${targetVersion}".`, {
        targetVersion,
      });
    }

    const diff = await this.designSystemService.diffVersions(
      currentRef.id,
      currentRef.version,
      normalizedTarget,
    );

    const changedComponents = new Set([
      ...diff.components.added,
      ...diff.components.removed,
      ...diff.components.changed,
    ]);
    const changedPatterns = new Set([
      ...diff.patterns.added,
      ...diff.patterns.removed,
      ...diff.patterns.changed,
    ]);

    const pages = await listPageFiles(entry.sandboxPath);
    const affectedPages: Array<{ page: string; reasons: string[] }> = [];

    for (const relPage of pages) {
      const content = await readFile(path.join(entry.sandboxPath, relPage), "utf8");
      const reasons: string[] = [];

      if (diff.tokens.changed.length > 0 || diff.tokens.removed.length > 0) {
        for (const tokenPath of [...diff.tokens.changed, ...diff.tokens.removed]) {
          const cssVar = `--${tokenPath
            .replace(/\./g, "-")
            .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
            .toLowerCase()}`;
          if (content.includes(cssVar)) {
            reasons.push(`References modified/removed token ${tokenPath}`);
          }
        }
      }

      for (const compId of changedComponents) {
        const pascal = compId
          .split("-")
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
          .join("");
        if (
          content.includes(`<${pascal}`) ||
          content.includes(`/${pascal}`) ||
          content.includes(`@ds/${currentRef.id}/${compId}`)
        ) {
          reasons.push(`Uses updated/removed component "${compId}"`);
        }
      }

      for (const patternId of changedPatterns) {
        if (content.includes(patternId)) {
          reasons.push(`References updated/removed pattern "${patternId}"`);
        }
      }

      if (reasons.length > 0) {
        affectedPages.push({ page: relPage, reasons });
      }
    }

    return {
      projectId: id,
      designSystemId: currentRef.id,
      currentVersion: currentRef.version,
      targetVersion: normalizedTarget,
      diff,
      affectedPages,
    };
  }

  async upgradeDesignSystem(
    id: string,
    targetVersion: string,
    designSystemId?: string,
  ): Promise<ProjectUpgradeResult> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const originalManifestRaw = await readFile(manifestPath, "utf8");
    const manifest = ProjectManifestSchema.parse(JSON.parse(originalManifestRaw));
    const refs = getProjectDesignSystemRefs(manifest);
    const targetRef = designSystemId ? refs.find((r) => r.id === designSystemId) : refs[0];

    if (!targetRef) {
      throw new InvalidVersionError(
        `Project "${id}" does not reference DesignSystem "${designSystemId ?? "default"}".`,
      );
    }

    const pinnedTarget = await this.designSystemService.inspect(targetRef.id, {
      version: targetVersion,
    });
    const resolvedVersion = pinnedTarget.version ?? targetVersion;
    const resolvedTag = pinnedTarget.tag ?? `v${resolvedVersion}`;

    if (resolvedVersion === targetRef.version) {
      throw new InvalidVersionError(
        `Project "${id}" is already pinned to ${targetRef.id}@${resolvedVersion}.`,
      );
    }

    await this.designSystemService.ensureMaterializedRelease(targetRef.id, resolvedVersion);

    const preUpgradeSha = await getHeadSha(entry.sandboxPath);
    const nextRefs = refs.map((r) =>
      r.id === targetRef.id ? { id: r.id, version: resolvedVersion, tag: resolvedTag } : r,
    );
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystems: nextRefs,
    };

    const projectDsRoot = this.homeStore.getProjectDesignSystemsDir(id);
    try {
      await writeJsonAtomic(manifestPath, nextManifest);
      const storeDir = this.homeStore.getDesignSystemStoreDir(targetRef.id, resolvedVersion);
      await installProjectDesignSystemSnapshot(
        projectDsRoot,
        storeDir,
        targetRef.id,
        resolvedVersion,
      );
      await this.faultInjection?.afterManifestBeforeCommit?.();

      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: upgrade design system ${targetRef.id} from v${targetRef.version} to v${resolvedVersion}`,
      );

      return {
        projectId: id,
        designSystemId: targetRef.id,
        fromVersion: targetRef.version,
        toVersion: resolvedVersion,
        commitSha,
      };
    } catch (error) {
      await resetMixed(entry.sandboxPath, preUpgradeSha).catch(() => undefined);
      await writeFileAtomic(manifestPath, originalManifestRaw).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Export a self-contained pure-UI workspace + compiled static HTML dist/ bundle + HANDOFF.json.
   */
  async exportProject(
    id: string,
    outputDir: string,
    options: { sourceDirOverride?: string } = {},
  ): Promise<ExportProjectResult> {
    const inspection = await this.inspect(id, options.sourceDirOverride);
    const resolvedOut = path.resolve(outputDir);
    await rm(resolvedOut, { recursive: true, force: true });
    await mkdir(resolvedOut, { recursive: true });

    const excluded = new Set([".git", ".murasaki", "node_modules", "dist"]);
    const entries = await readdir(inspection.sandboxPath);
    for (const item of entries) {
      if (excluded.has(item)) {
        continue;
      }
      await cp(path.join(inspection.sandboxPath, item), path.join(resolvedOut, item), {
        recursive: true,
      });
    }

    // Build offline file:// static HTML bundle into <outputDir>/dist/
    await exportStaticHtmlBundle({
      workspaceDir: inspection.sandboxPath,
      outDir: path.join(resolvedOut, "dist"),
      homeDir: this.homeStore.homeDir,
    });

    const acceptedGlobalDdrs = inspection.designSystemSnapshot.ddrs.filter(
      (d) => d.status === "Accepted",
    );
    const acceptedLocalDdrs = inspection.localDdrs.filter((d) => d.status === "Accepted");
    const refs = getProjectDesignSystemRefs(inspection.manifest);
    const primary = refs[0];

    const handoff = {
      schemaVersion: "1",
      exportedAt: new Date().toISOString(),
      project: {
        id: inspection.manifest.id,
        name: inspection.manifest.name,
        runtime: inspection.manifest.runtime ?? "murasaki-ui-sdk",
        pages: inspection.pages,
      },
      designSystems: refs,
      designSystem: {
        id: primary?.id ?? "local",
        version: primary?.version ?? "0.0.0",
        foundation: inspection.designSystemSnapshot.foundation,
        components: inspection.designSystemSnapshot.components.map((c) => ({
          id: c.id,
          name: c.name,
          props: c.props,
          usage: c.usage,
        })),
        patterns: inspection.designSystemSnapshot.patterns,
        exemplars: inspection.designSystemSnapshot.exemplars,
        motions: inspection.designSystemSnapshot.motions ?? [],
      },
      acceptedDdrs: [...acceptedGlobalDdrs, ...acceptedLocalDdrs],
    };

    const handoffPath = path.join(resolvedOut, "HANDOFF.json");
    await writeJsonAtomic(handoffPath, handoff);

    const exportedFiles = await listRelativeFiles(resolvedOut);
    return {
      projectId: id,
      outputDir: resolvedOut,
      exportedFiles,
      handoffPath,
    };
  }
}

async function listRelativeFiles(rootDir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(path.join(rootDir, prefix), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listRelativeFiles(rootDir, rel)));
    } else {
      files.push(rel);
    }
  }
  return files.sort();
}
