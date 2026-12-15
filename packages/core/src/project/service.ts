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
import {
  commitAll,
  exportTreeAtRef,
  getHeadSha,
  initRepo,
  resetMixed,
} from "../infra/git-sandbox.js";
import { MurasakiStateDb } from "../infra/state-db.js";
import { HomeStore, type TrashFilter } from "../registry/home-store.js";
import { exportStaticHtmlBundle } from "../runtime/static-exporter.js";
import { type Ddr, DdrIndexSchema, type DesignSystemSnapshot } from "../schemas/design-system.js";
import {
  type DesignSystemRef,
  getProjectDesignSystemRefs,
  ProjectIdSchema,
  type ProjectManifest,
  ProjectManifestSchema,
} from "../schemas/project.js";
import { type ProjectTemplateId, writeStarterProject } from "./templates.js";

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
  designSystem?: DesignSystemRef;
  hasLocalDesignSystem: boolean;
  frameCount?: number;
  previewDataUrl?: string;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
}

async function computeProjectUpdatedAt(sandboxPath: string, fallbackIso: string): Promise<string> {
  let latestMs = Date.parse(fallbackIso);
  if (Number.isNaN(latestMs)) latestMs = 0;
  const candidates = [
    sandboxPath,
    path.join(sandboxPath, "murasaki.project.json"),
    path.join(sandboxPath, "murasaki.canvas.json"),
    path.join(sandboxPath, "src"),
    path.join(sandboxPath, "src", "pages"),
    path.join(sandboxPath, ".git", "logs", "HEAD"),
    path.join(sandboxPath, ".git", "index"),
  ];
  await Promise.all(
    candidates.map(async (target) => {
      try {
        const info = await stat(target);
        if (info.mtimeMs > latestMs) latestMs = info.mtimeMs;
      } catch {
        // Optional path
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
  const pagesDir = path.join(sandboxPath, "src", "pages");
  if (!existsSync(pagesDir)) {
    return [];
  }
  const entries = await readdir(pagesDir);
  return entries
    .filter((name) => name.endsWith(".tsx") || name.endsWith(".jsx"))
    .sort()
    .map((name) => `src/pages/${name}`);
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

  async requireProjectEntry(id: string, options: { allowTrashed?: boolean } = {}) {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry || !existsSync(entry.sandboxPath) || (!options.allowTrashed && entry.trashedAt)) {
      throw new ProjectNotFoundError(id);
    }
    return entry;
  }

  async readManifest(sandboxPath: string): Promise<ProjectManifest> {
    const raw = await readJsonFile(path.join(sandboxPath, "murasaki.project.json"));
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

      for (const ref of refs) {
        const storeDir = this.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
        await installProjectDesignSystemSnapshot(workspaceDir, storeDir, ref.id, ref.version);
      }

      await initRepo(sandboxPath);
      await commitAll(sandboxPath, `milestone: 初始化项目「${input.name.trim()}」`);
      await this.faultInjection?.afterInitBeforeRegister?.();

      await this.homeStore.registerProject({
        id,
        name: input.name,
        sandboxPath,
        designSystemId: primary?.id ?? "none",
        designSystemVersion: primary?.version ?? "0.0.0",
        createdAt,
      });

      return {
        id,
        name: input.name,
        description,
        sandboxPath,
        runtime: "murasaki-ui-sdk",
        designSystems: refs,
        ...(primary ? { designSystem: primary } : {}),
        hasLocalDesignSystem: false,
        createdAt,
        updatedAt: createdAt,
      };
    } catch (error) {
      await this.homeStore.unregisterProject(id).catch(() => undefined);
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
      const primary = refs[0];

      let frameCount = 0;
      try {
        const canvasRaw = await readFile(
          path.join(entry.sandboxPath, "murasaki.canvas.json"),
          "utf8",
        );
        const parsedCanvas = JSON.parse(canvasRaw) as { frames?: Record<string, unknown> };
        if (parsedCanvas?.frames && typeof parsedCanvas.frames === "object") {
          frameCount = Object.keys(parsedCanvas.frames).length;
        }
      } catch {
        // Optional canvas frame count
      }

      let previewDataUrl: string | undefined;
      try {
        const previewPath = path.join(
          this.homeStore.getProjectWorkspaceDir(entry.id),
          "preview.jpg",
        );
        if (existsSync(previewPath)) {
          const buf = await readFile(previewPath);
          if (buf.byteLength > 0 && buf.byteLength <= 512 * 1024) {
            previewDataUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
          }
        }
      } catch {
        // Optional preview thumbnail
      }

      const updatedAt = await computeProjectUpdatedAt(entry.sandboxPath, manifest.createdAt);

      return {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        sandboxPath: entry.sandboxPath,
        runtime: manifest.runtime ?? "murasaki-ui-sdk",
        designSystems: refs,
        ...(primary ? { designSystem: primary } : {}),
        hasLocalDesignSystem: existsSync(path.join(entry.sandboxPath, "design-system")),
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
        ...(fallbackRef ? { designSystem: fallbackRef } : {}),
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
    const manifestPath = path.join(entry.sandboxPath, "murasaki.project.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const updatedManifest: ProjectManifest = {
      ...manifest,
      name: trimmed,
    };
    await writeJsonAtomic(manifestPath, updatedManifest);
    await this.homeStore.registerProject({
      ...entry,
      name: trimmed,
    });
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

      const sourcePreview = path.join(sourceWorkspaceDir, "preview.jpg");
      if (existsSync(sourcePreview)) {
        await cp(sourcePreview, path.join(newWorkspaceDir, "preview.jpg"));
      }

      const nextManifest: ProjectManifest = {
        ...sourceManifest,
        id: newId,
        name: newName,
        createdAt,
      };
      await writeJsonAtomic(path.join(newSandboxPath, "murasaki.project.json"), nextManifest);

      await initRepo(newSandboxPath);
      await commitAll(newSandboxPath, `milestone: 从「${sourceManifest.name}」创建副本`);

      const refs = getProjectDesignSystemRefs(nextManifest);
      const primary = refs[0];
      const nextRegistryEntry = {
        id: newId,
        name: newName,
        sandboxPath: newSandboxPath,
        designSystemId: primary?.id ?? "none",
        designSystemVersion: primary?.version ?? "0.0.0",
        createdAt,
      };
      await this.homeStore.registerProject(nextRegistryEntry);
      return this.readSummaryFromEntry(nextRegistryEntry);
    } catch (error) {
      await this.homeStore.unregisterProject(newId).catch(() => undefined);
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
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry) {
      throw new ProjectNotFoundError(id);
    }
    const trashedAt = entry.trashedAt ?? new Date().toISOString();
    const updated = (await this.homeStore.setProjectTrashedAt(id, trashedAt)) ?? {
      ...entry,
      trashedAt,
    };
    return this.readSummaryFromEntry(updated);
  }

  async restore(id: string): Promise<ProjectSummary> {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry || !existsSync(entry.sandboxPath)) {
      throw new ProjectNotFoundError(id);
    }
    const updated = (await this.homeStore.setProjectTrashedAt(id, undefined)) ?? {
      id: entry.id,
      name: entry.name,
      sandboxPath: entry.sandboxPath,
      designSystemId: entry.designSystemId,
      designSystemVersion: entry.designSystemVersion,
      createdAt: entry.createdAt,
    };
    return this.readSummaryFromEntry(updated);
  }

  async deletePermanently(id: string): Promise<{ id: string; deleted: boolean }> {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry) {
      throw new ProjectNotFoundError(id);
    }

    await this.homeStore.unregisterProject(id);

    const workspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    const targets = Array.from(
      new Set([workspaceDir, entry.sandboxPath, this.homeStore.getProjectCapturesDir(id)]),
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
   * Bind or update an external DesignSystem reference in `murasaki.project.json` (zero file copy).
   */
  async bindDesignSystem(
    id: string,
    designSystemId: string,
    version?: string,
  ): Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "murasaki.project.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const ref = await this.resolveAndMaterializeRef(designSystemId, version);
    const existingRefs = getProjectDesignSystemRefs(manifest);
    const nextRefs = [...existingRefs.filter((r) => r.id !== designSystemId), ref];
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystems: nextRefs,
      ...(nextRefs[0] ? { designSystem: nextRefs[0] } : {}),
    };

    const workspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    await writeJsonAtomic(manifestPath, nextManifest);
    const storeDir = this.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
    await installProjectDesignSystemSnapshot(workspaceDir, storeDir, ref.id, ref.version);
    const commitSha = await commitAll(
      entry.sandboxPath,
      `chore: bind design system ${ref.id}@${ref.version}`,
    );
    if (nextRefs[0]) {
      await this.homeStore.registerProject({
        ...entry,
        designSystemId: nextRefs[0].id,
        designSystemVersion: nextRefs[0].version,
      });
    }
    return { projectId: id, designSystems: nextRefs, commitSha };
  }

  /**
   * Unbind an external DesignSystem reference from `murasaki.project.json`.
   */
  async unbindDesignSystem(
    id: string,
    designSystemId: string,
  ): Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "murasaki.project.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const nextRefs = getProjectDesignSystemRefs(manifest).filter((r) => r.id !== designSystemId);
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystems: nextRefs,
      designSystem: nextRefs[0],
    };

    const workspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    await writeJsonAtomic(manifestPath, nextManifest);
    await removeProjectDesignSystemSnapshots(workspaceDir, designSystemId);
    const commitSha = await commitAll(
      entry.sandboxPath,
      `chore: unbind design system ${designSystemId}`,
    );
    await this.homeStore.registerProject({
      ...entry,
      designSystemId: nextRefs[0]?.id ?? "none",
      designSystemVersion: nextRefs[0]?.version ?? "0.0.0",
    });
    return { projectId: id, designSystems: nextRefs, commitSha };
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
    const manifestPath = path.join(entry.sandboxPath, "murasaki.project.json");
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
      ...(nextRefs[0] ? { designSystem: nextRefs[0] } : {}),
    };

    const workspaceDir = this.homeStore.getProjectWorkspaceDir(id);
    try {
      await writeJsonAtomic(manifestPath, nextManifest);
      const storeDir = this.homeStore.getDesignSystemStoreDir(targetRef.id, resolvedVersion);
      await installProjectDesignSystemSnapshot(
        workspaceDir,
        storeDir,
        targetRef.id,
        resolvedVersion,
      );
      await this.faultInjection?.afterManifestBeforeCommit?.();

      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: upgrade design system ${targetRef.id} from v${targetRef.version} to v${resolvedVersion}`,
      );

      if (nextRefs[0]) {
        await this.homeStore.registerProject({
          ...entry,
          designSystemId: nextRefs[0].id,
          designSystemVersion: nextRefs[0].version,
        });
      }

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
      await this.homeStore.registerProject(entry).catch(() => undefined);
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
          variants: c.variants,
          usage: c.usage,
        })),
        patterns: inspection.designSystemSnapshot.patterns,
        exemplars: inspection.designSystemSnapshot.exemplars,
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
