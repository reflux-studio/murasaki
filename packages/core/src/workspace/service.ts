import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import type { DesignSystemDiff, ReleaseBumpKind } from "../design-system/diff.js";
import { diffDesignSystemSnapshots } from "../design-system/diff.js";
import { readRegistrySnapshot, resolveWorkspaceDesignSystem } from "../design-system/resolver.js";
import { exportDtcgTokens, type TokenExportFormat } from "../design-system/token-exporter.js";
import { validateDesignSystemDir } from "../design-system/validator.js";
import {
  DesignSystemNotFoundError,
  DesignSystemValidationError,
  GovernanceError,
  InvalidDesignSystemIdError,
  InvalidVersionError,
  InvalidWorkspaceIdError,
  MurasakiError,
  UnreleasedDesignSystemError,
  type ValidationIssue,
  VersionNotFoundError,
  WorkspaceAlreadyExistsError,
  WorkspaceNotFoundError,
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
import { DesignSystemRegistryService } from "../registry/ds-registry-service.js";
import { HomeStore, type TrashFilter } from "../registry/home-store.js";
import { exportStaticHtmlBundle } from "../runtime/static-exporter.js";
import { CanvasDocumentSchema, type TargetPlatform } from "../schemas/canvas.js";
import { type Ddr, DdrIndexSchema, DesignSystemIdSchema } from "../schemas/design-system.js";
import {
  type AppConfig,
  AppConfigSchema,
  type ExternalDsRef,
  getWorkspaceDesignSystemRefs,
  WorkspaceIdSchema,
  type WorkspaceManifest,
  WorkspaceManifestSchema,
} from "../schemas/workspace.js";
import {
  type GeneratedReleaseSummary,
  generateReleaseSummary,
} from "../timeline/summary-generator.js";
import {
  createAppStarterFiles,
  type WorkspaceTemplateId,
  writeStarterWorkspace,
} from "./templates.js";

export interface WorkspaceFaultInjection {
  afterInitBeforeRegister?: () => Promise<void> | void;
  afterManifestBeforeCommit?: () => Promise<void> | void;
}

export interface WorkspaceServiceOptions {
  homeDir?: string;
  registryService?: DesignSystemRegistryService;
  faultInjection?: WorkspaceFaultInjection;
}

export interface InitWorkspaceInput {
  id: string;
  name: string;
  description?: string;
  /** Optional list of external Registry DS references (`{ id, version }`). */
  designSystems?: Array<{ id: string; version?: string }>;
  template?: WorkspaceTemplateId;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  description: string;
  sandboxPath: string;
  runtime: "murasaki-ui-sdk";
  designSystems: ExternalDsRef[];
  apps: AppConfig[];
  hasLocalDesignSystem: boolean;
  frameCount?: number;
  previewDataUrl?: string;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
  /** Present only when the manifest is malformed or the name is empty (list-level fault isolation). */
  diagnostic?: string;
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
  workspaceId: string;
  app: AppConfig;
  apps: AppConfig[];
}

export interface DeleteAppResult {
  workspaceId: string;
  deletedAppId: string;
  apps: AppConfig[];
}

export interface WorkspaceInspection {
  manifest: WorkspaceManifest;
  sandboxPath: string;
  pages: string[];
  localDdrs: Ddr[];
}

export interface WorkspaceUpgradePreview {
  workspaceId: string;
  designSystemId: string;
  currentVersion: string;
  targetVersion: string;
  diff: DesignSystemDiff;
}

export interface WorkspaceUpgradeResult {
  workspaceId: string;
  designSystemId: string;
  fromVersion: string;
  toVersion: string;
  commitSha: string;
}

export interface LocalDesignSystemTarget {
  workspaceId: string;
  workspaceDir: string;
  dsId: string;
  dsDir: string;
}

export interface LocalDesignSystemReleasePreview {
  workspaceId: string;
  workspaceDir: string;
  dsId: string;
  dsDir: string;
  latestVersion: string | null;
  nextVersion: string;
  recommendedBump: ReleaseBumpKind;
  title: string;
  notes: string;
  summary: GeneratedReleaseSummary;
  diff: DesignSystemDiff;
}

export interface ExportWorkspaceResult {
  workspaceId: string;
  outputDir: string;
  exportedFiles: string[];
  handoffPath: string;
}

async function computeWorkspaceUpdatedAt(
  sandboxPath: string,
  fallbackIso: string,
): Promise<string> {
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

async function listPageFiles(sandboxPath: string): Promise<string[]> {
  const appsDir = path.join(sandboxPath, "apps");
  if (!existsSync(appsDir)) return [];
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
  } catch (error) {
    if (isEnoentError(error)) return false;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read local DesignSystem directory "${dsRoot}": ${message}`, {
      cause: error,
    });
  }
}

async function listLocalDesignSystemIdsInDir(sandboxPath: string): Promise<string[]> {
  const dsRoot = path.join(sandboxPath, "design-systems");
  const entries = existsSync(dsRoot) ? await readdir(dsRoot, { withFileTypes: true }) : [];
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

function assertValidWorkspaceId(id: string): string {
  const check = WorkspaceIdSchema.safeParse(id);
  if (!check.success) {
    throw new InvalidWorkspaceIdError(id);
  }
  return check.data;
}

function assertValidDesignSystemId(dsId: string): string {
  const check = DesignSystemIdSchema.safeParse(dsId);
  if (!check.success) {
    throw new InvalidDesignSystemIdError(dsId);
  }
  return check.data;
}

function normalizeVersion(version: string): string {
  const normalized = semver.valid(version);
  if (!normalized) {
    throw new InvalidVersionError(`Invalid SemVer version "${version}".`, { version });
  }
  return normalized;
}

function isSameOrAncestorPath(ancestor: string, target: string): boolean {
  const rel = path.relative(ancestor, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function appendDiagnostic(current: string | undefined, message: string): string {
  return current ? `${current}; ${message}` : message;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function cleanupPaths(targets: string[]): Promise<void> {
  await Promise.allSettled(
    targets.map(async (target) => {
      if (!existsSync(target)) return;
      await rm(target, { recursive: true, force: true });
    }),
  );
}

async function cleanupFiles(targets: string[]): Promise<void> {
  await Promise.allSettled(
    targets.map(async (target) => {
      if (!existsSync(target)) return;
      await rm(target, { force: true });
    }),
  );
}

function rollbackFailureError(originalError: unknown, rollbackErrors: unknown[]): MurasakiError {
  const originalMessage = errorMessage(originalError);
  const rollbackMessage = rollbackErrors.map((error) => errorMessage(error)).join("; ");
  return new MurasakiError(
    "WORKSPACE_ROLLBACK_FAILED",
    `Workspace mutation failed: ${originalMessage}; rollback also failed: ${rollbackMessage}`,
    { originalError, rollbackErrors },
  );
}

interface WorkspaceMutationTarget {
  sandboxPath: string;
  manifestPath: string;
  originalManifestRaw: string;
  preMutationSha: string;
}

async function rollbackWorkspaceMutation(
  target: WorkspaceMutationTarget,
  originalError: unknown,
): Promise<never> {
  const rollbackErrors: unknown[] = [];
  try {
    await resetMixed(target.sandboxPath, target.preMutationSha);
  } catch (error) {
    rollbackErrors.push(error);
  }
  try {
    await writeFileAtomic(target.manifestPath, target.originalManifestRaw);
  } catch (error) {
    rollbackErrors.push(error);
  }
  if (rollbackErrors.length > 0) {
    throw rollbackFailureError(originalError, rollbackErrors);
  }
  throw originalError;
}

async function hasLocalDesignSystemWithManifest(
  sandboxPath: string,
  dsId: string,
): Promise<boolean> {
  const dsDir = path.join(sandboxPath, "design-systems", dsId);
  try {
    await stat(path.join(dsDir, "ds.json"));
    return true;
  } catch (error) {
    if (isEnoentError(error)) return false;
    throw error;
  }
}

async function validateAppDesignSystems(
  sandboxPath: string,
  manifest: WorkspaceManifest,
  dsIds: string[],
): Promise<void> {
  if (dsIds.length === 0) return;
  const boundIds = new Set(getWorkspaceDesignSystemRefs(manifest).map((ref) => ref.id));
  for (const dsId of dsIds) {
    assertValidDesignSystemId(dsId);
    if (boundIds.has(dsId)) continue;
    if (await hasLocalDesignSystemWithManifest(sandboxPath, dsId)) continue;
    throw new DesignSystemNotFoundError(dsId);
  }
}

/**
 * Core service owning the single unified Workspace container (D1).
 */
export class WorkspaceService {
  readonly homeStore: HomeStore;
  readonly registryService: DesignSystemRegistryService;
  private readonly faultInjection?: WorkspaceFaultInjection;

  constructor(options: WorkspaceServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.registryService =
      options.registryService ?? new DesignSystemRegistryService({ homeDir: options.homeDir });
    this.faultInjection = options.faultInjection;
  }

  private ensureExternalGitRegistered(id: string, sandboxPath: string): string {
    const gitDir = this.homeStore.getGitStoreDir(id);
    if (existsSync(gitDir) && !existsSync(path.join(sandboxPath, ".git"))) {
      registerExternalGitDir(sandboxPath, gitDir);
    }
    return gitDir;
  }

  async requireWorkspaceEntry(
    id: string,
    options: { allowTrashed?: boolean } = {},
  ): Promise<Awaited<ReturnType<HomeStore["getWorkspaceEntry"]>> & { sandboxPath: string }> {
    assertValidWorkspaceId(id);
    const entry = await this.homeStore.getWorkspaceEntry(id);
    if (!entry || !existsSync(entry.sandboxPath) || (!options.allowTrashed && entry.trashedAt)) {
      throw new WorkspaceNotFoundError(id);
    }
    this.ensureExternalGitRegistered(id, entry.sandboxPath);
    return entry as Awaited<ReturnType<HomeStore["getWorkspaceEntry"]>> & { sandboxPath: string };
  }

  async readManifest(sandboxPath: string): Promise<WorkspaceManifest> {
    const manifestPath = path.join(sandboxPath, "workspace.json");
    let raw: unknown;
    try {
      raw = await readJsonFile(manifestPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to parse workspace.json at "${manifestPath}": ${message}`, {
        cause: error,
      });
    }
    return WorkspaceManifestSchema.parse(raw);
  }

  async init(input: InitWorkspaceInput): Promise<WorkspaceSummary> {
    const id = assertValidWorkspaceId(input.id);
    const existing = await this.homeStore.getWorkspaceEntry(id);
    const workspaceDir = this.homeStore.getWorkspaceDir(id);
    const sandboxPath = this.homeStore.getWorkspaceSandboxDir(id);
    const trashDir = this.homeStore.getTrashedWorkspaceDir(id);
    const activeExists = existsSync(workspaceDir);
    const trashExists = existsSync(trashDir);
    if (existing || activeExists || trashExists) {
      throw new WorkspaceAlreadyExistsError(id, {
        inTrash: Boolean(existing?.trashedAt) || (!activeExists && trashExists),
      });
    }

    const refs: ExternalDsRef[] = [];
    for (const req of input.designSystems ?? []) {
      assertValidDesignSystemId(req.id);
      let version: string;
      if (req.version !== undefined) {
        version = normalizeVersion(req.version);
        const snapshotDir = this.homeStore.getRegistryDesignSystemVersionDir(req.id, version);
        if (!existsSync(path.join(snapshotDir, "ds.json"))) {
          throw new VersionNotFoundError(req.id, version);
        }
      } else {
        const latest = await this.registryService.getLatestPublishedVersion(req.id);
        if (!latest) {
          throw new UnreleasedDesignSystemError(req.id);
        }
        version = latest;
      }
      if (refs.some((r) => r.id === req.id)) continue;
      refs.push({ id: req.id, version });
    }

    const createdAt = new Date().toISOString();
    const description = input.description?.trim() ?? "";

    try {
      await mkdir(sandboxPath, { recursive: true });
      await writeStarterWorkspace(sandboxPath, {
        id,
        name: input.name,
        description,
        createdAt,
        designSystems: refs,
        template: input.template,
      });

      const gitDir = this.homeStore.getGitStoreDir(id);
      await initRepo(sandboxPath, { gitDir });
      await commitAll(sandboxPath, "milestone: 初始化工作区模板");
      await this.faultInjection?.afterInitBeforeRegister?.();

      const createdManifest = await this.readManifest(sandboxPath);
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
      unregisterExternalGitDir(sandboxPath);
      await cleanupPaths([workspaceDir, this.homeStore.getGitStoreDir(id)]);
      await cleanupFiles([this.homeStore.getWorkspacePreviewPath(id)]);
      throw error;
    }
  }

  private async readSummaryFromEntry(
    entry: {
      id: string;
      name: string;
      sandboxPath: string;
      createdAt: string;
      trashedAt?: string;
      parseError?: string;
    },
    options: { tolerant?: boolean } = {},
  ): Promise<WorkspaceSummary> {
    let manifest: WorkspaceManifest;
    try {
      if (entry.parseError) throw new Error(entry.parseError);
      manifest = await this.readManifest(entry.sandboxPath);
    } catch (error) {
      if (options.tolerant) {
        const diagnostic =
          error instanceof Error
            ? error.message
            : `Failed to parse workspace.json: ${String(error)}`;
        return {
          id: entry.id,
          name: entry.name,
          description: "",
          sandboxPath: entry.sandboxPath,
          runtime: "murasaki-ui-sdk",
          designSystems: [],
          apps: [],
          hasLocalDesignSystem: false,
          frameCount: 0,
          createdAt: entry.createdAt,
          updatedAt: entry.createdAt,
          ...(entry.trashedAt ? { trashedAt: entry.trashedAt } : {}),
          diagnostic,
        };
      }
      throw error;
    }

    if (!manifest.name || manifest.name.trim().length === 0) {
      if (options.tolerant) {
        return {
          id: manifest.id,
          name: entry.name,
          description: manifest.description,
          sandboxPath: entry.sandboxPath,
          runtime: "murasaki-ui-sdk",
          designSystems: getWorkspaceDesignSystemRefs(manifest),
          apps: manifest.apps,
          hasLocalDesignSystem: await hasLocalDesignSystemsDir(entry.sandboxPath),
          frameCount: 0,
          createdAt: manifest.createdAt,
          updatedAt: manifest.createdAt,
          ...(entry.trashedAt ? { trashedAt: entry.trashedAt } : {}),
          diagnostic: "Workspace name is empty.",
        };
      }
      throw new Error(`Workspace "${manifest.id}" has an empty name in workspace.json.`);
    }

    let diagnostic: string | undefined;
    let frameCount = 0;
    const canvasPath = path.join(entry.sandboxPath, "canvas.json");
    if (existsSync(canvasPath)) {
      try {
        const canvasRaw = await readFile(canvasPath, "utf8");
        const parsedCanvas = JSON.parse(canvasRaw) as { frames?: Record<string, unknown> };
        if (parsedCanvas?.frames && typeof parsedCanvas.frames === "object") {
          frameCount = Object.keys(parsedCanvas.frames).length;
        }
      } catch (error) {
        if (!options.tolerant) throw error;
        frameCount = 0;
        diagnostic = appendDiagnostic(
          diagnostic,
          `Failed to parse canvas.json at "${canvasPath}": ${errorMessage(error)}`,
        );
      }
    }

    let previewDataUrl: string | undefined;
    const previewPath = this.homeStore.getWorkspacePreviewPath(entry.id);
    if (existsSync(previewPath)) {
      try {
        const buf = await readFile(previewPath);
        if (buf.byteLength > 0 && buf.byteLength <= 512 * 1024) {
          previewDataUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
        }
      } catch (error) {
        if (!options.tolerant) throw error;
        diagnostic = appendDiagnostic(
          diagnostic,
          `Failed to read workspace preview at "${previewPath}": ${errorMessage(error)}`,
        );
      }
    }

    let hasLocalDesignSystem = false;
    try {
      hasLocalDesignSystem = await hasLocalDesignSystemsDir(entry.sandboxPath);
    } catch (error) {
      if (!options.tolerant) throw error;
      diagnostic = appendDiagnostic(
        diagnostic,
        `Failed to inspect local DesignSystems: ${errorMessage(error)}`,
      );
    }

    let updatedAt = manifest.createdAt;
    try {
      updatedAt = await computeWorkspaceUpdatedAt(entry.sandboxPath, manifest.createdAt);
    } catch (error) {
      if (!options.tolerant) throw error;
      diagnostic = appendDiagnostic(
        diagnostic,
        `Failed to compute workspace updatedAt: ${errorMessage(error)}`,
      );
    }

    return {
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      sandboxPath: entry.sandboxPath,
      runtime: manifest.runtime ?? "murasaki-ui-sdk",
      designSystems: getWorkspaceDesignSystemRefs(manifest),
      apps: manifest.apps,
      hasLocalDesignSystem,
      frameCount,
      ...(previewDataUrl ? { previewDataUrl } : {}),
      createdAt: manifest.createdAt,
      updatedAt,
      ...(entry.trashedAt ? { trashedAt: entry.trashedAt } : {}),
      ...(diagnostic ? { diagnostic } : {}),
    };
  }

  async list(options: { trashed?: TrashFilter } = {}): Promise<WorkspaceSummary[]> {
    const entries = await this.homeStore.listWorkspaceEntries({ trashed: options.trashed });
    const results: WorkspaceSummary[] = [];
    for (const entry of entries) {
      results.push(await this.readSummaryFromEntry(entry, { tolerant: true }));
    }
    results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return results;
  }

  async inspect(id: string, targetDirOverride?: string): Promise<WorkspaceInspection> {
    const entry = await this.requireWorkspaceEntry(id);
    const rootDir = targetDirOverride ?? entry.sandboxPath;
    const manifest = await this.readManifest(rootDir);
    if (!manifest.name || manifest.name.trim().length === 0) {
      throw new Error(`Workspace "${manifest.id}" has an empty name in workspace.json.`);
    }
    const pages = await listPageFiles(rootDir);
    const ddrPath = path.join(rootDir, ".murasaki", "ddr.json");
    const localDdrs = existsSync(ddrPath)
      ? DdrIndexSchema.parse(await readJsonFile(ddrPath)).ddrs
      : [];
    return { manifest, sandboxPath: rootDir, pages, localDdrs };
  }

  async inspectResolvedDesignSystem(id: string, appId?: string, targetDirOverride?: string) {
    const entry = await this.requireWorkspaceEntry(id);
    const rootDir = targetDirOverride ?? entry.sandboxPath;
    return resolveWorkspaceDesignSystem({
      workspaceDir: rootDir,
      appId,
      homeDir: this.homeStore.homeDir,
    });
  }

  private async allocateCopyId(sourceId: string, explicitId?: string): Promise<string> {
    if (explicitId) {
      const candidateId = assertValidWorkspaceId(explicitId);
      const existing = await this.homeStore.getWorkspaceEntry(candidateId);
      const wsDir = this.homeStore.getWorkspaceDir(candidateId);
      const trashDir = this.homeStore.getTrashedWorkspaceDir(candidateId);
      const activeExists = existsSync(wsDir);
      const trashExists = existsSync(trashDir);
      if (existing || activeExists || trashExists) {
        throw new WorkspaceAlreadyExistsError(candidateId, {
          inTrash: Boolean(existing?.trashedAt) || (!activeExists && trashExists),
        });
      }
      return candidateId;
    }
    const base = `${sourceId}-copy`.slice(0, 56).replace(/-+$/, "");
    for (let i = 1; i <= 99; i += 1) {
      const candidate = i === 1 ? base : `${base}-${i}`.slice(0, 64);
      const check = WorkspaceIdSchema.safeParse(candidate);
      if (!check.success) continue;
      const existing = await this.homeStore.getWorkspaceEntry(check.data);
      const wsDir = this.homeStore.getWorkspaceDir(check.data);
      const trashDir = this.homeStore.getTrashedWorkspaceDir(check.data);
      if (!existing && !existsSync(wsDir) && !existsSync(trashDir)) return check.data;
    }
    throw new WorkspaceAlreadyExistsError(`${sourceId}-copy`);
  }

  async rename(id: string, nextName: string): Promise<WorkspaceSummary> {
    const trimmed = nextName.trim();
    if (!trimmed) throw new InvalidWorkspaceIdError("Workspace name cannot be empty.");
    const entry = await this.requireWorkspaceEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    await writeJsonAtomic(manifestPath, { ...manifest, name: trimmed });
    return this.readSummaryFromEntry({ ...entry, name: trimmed });
  }

  async duplicate(
    sourceId: string,
    input?: { id?: string; name?: string; fromRef?: string },
  ): Promise<WorkspaceSummary> {
    const sourceEntry = await this.requireWorkspaceEntry(sourceId);
    const sourceManifest = await this.readManifest(sourceEntry.sandboxPath);
    const newId = await this.allocateCopyId(sourceId, input?.id);
    const newName = input?.name?.trim() || `${sourceManifest.name} Copy`;
    const newWorkspaceDir = this.homeStore.getWorkspaceDir(newId);
    const newSandboxPath = this.homeStore.getWorkspaceSandboxDir(newId);
    const newGitDir = this.homeStore.getGitStoreDir(newId);
    const targetPreview = this.homeStore.getWorkspacePreviewPath(newId);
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

      await rm(path.join(newSandboxPath, ".murasaki", "dist"), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      await rm(path.join(newSandboxPath, ".murasaki", ".entries"), {
        recursive: true,
        force: true,
      }).catch(() => undefined);

      const sourcePreview = this.homeStore.getWorkspacePreviewPath(sourceId);
      if (existsSync(sourcePreview)) {
        await mkdir(path.dirname(targetPreview), { recursive: true });
        await cp(sourcePreview, targetPreview);
      }

      const nextManifest: WorkspaceManifest = {
        ...sourceManifest,
        id: newId,
        name: newName,
        createdAt,
      };
      await writeJsonAtomic(path.join(newSandboxPath, "workspace.json"), nextManifest);

      await initRepo(newSandboxPath, { gitDir: newGitDir });
      await commitAll(newSandboxPath, `milestone: 从「${sourceManifest.name}」创建副本`);

      return this.readSummaryFromEntry({
        id: newId,
        name: newName,
        sandboxPath: newSandboxPath,
        createdAt,
      });
    } catch (error) {
      unregisterExternalGitDir(newSandboxPath);
      await cleanupPaths([newWorkspaceDir, newGitDir]);
      await cleanupFiles([targetPreview]);
      throw error;
    }
  }

  async trash(id: string): Promise<WorkspaceSummary> {
    assertValidWorkspaceId(id);
    const updated = await this.homeStore.moveWorkspaceToTrash(id);
    if (!updated) throw new WorkspaceNotFoundError(id);
    return this.readSummaryFromEntry(updated, { tolerant: true });
  }

  async restore(id: string): Promise<WorkspaceSummary> {
    assertValidWorkspaceId(id);
    const updated = await this.homeStore.restoreWorkspaceFromTrash(id);
    if (!updated) throw new WorkspaceNotFoundError(id);
    return this.readSummaryFromEntry(updated, { tolerant: true });
  }

  async deletePermanently(id: string): Promise<{ id: string; deleted: boolean }> {
    assertValidWorkspaceId(id);
    const entry = await this.homeStore.getWorkspaceEntry(id);
    if (!entry) throw new WorkspaceNotFoundError(id);

    const activeDir = this.homeStore.getWorkspaceDir(id);
    const trashDir = this.homeStore.getTrashedWorkspaceDir(id);
    unregisterExternalGitDir(entry.sandboxPath);
    const externalGitDir = this.homeStore.getGitStoreDir(id);
    const targets = Array.from(
      new Set([
        activeDir,
        trashDir,
        entry.sandboxPath,
        this.homeStore.getWorkspacePreviewPath(id),
        this.homeStore.getWorkspaceCapturesDir(id),
        externalGitDir,
      ]),
    );
    for (const target of targets) {
      if (existsSync(target)) {
        await rm(target, { recursive: true, force: true });
      }
    }

    const handoffsDir = this.homeStore.getHandoffsDir();
    if (existsSync(handoffsDir)) {
      const files = await readdir(handoffsDir);
      for (const file of files) {
        if (file.startsWith(`${id}__`) || file.startsWith(`${id}.`)) {
          await rm(path.join(handoffsDir, file), { force: true });
        }
      }
    }

    const stateDbPath = this.homeStore.getStateDbPath();
    if (existsSync(stateDbPath)) {
      const stateDb = new MurasakiStateDb(this.homeStore.homeDir);
      try {
        stateDb.deleteWorkspaceData(id);
      } finally {
        stateDb.close();
      }
    }
    return { id, deleted: true };
  }

  async bindDesignSystem(
    id: string,
    designSystemId: string,
    version?: string,
  ): Promise<{ workspaceId: string; designSystems: ExternalDsRef[]; commitSha: string }> {
    const entry = await this.requireWorkspaceEntry(id);
    assertValidDesignSystemId(designSystemId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const originalManifestRaw = await readFile(manifestPath, "utf8");
    let resolvedVersion: string;
    if (version !== undefined) {
      resolvedVersion = normalizeVersion(version);
      const snapshotDir = this.homeStore.getRegistryDesignSystemVersionDir(
        designSystemId,
        resolvedVersion,
      );
      if (!existsSync(path.join(snapshotDir, "ds.json"))) {
        throw new VersionNotFoundError(designSystemId, resolvedVersion);
      }
    } else {
      const latest = await this.registryService.getLatestPublishedVersion(designSystemId);
      if (!latest) {
        throw new UnreleasedDesignSystemError(designSystemId);
      }
      resolvedVersion = latest;
    }
    const ref: ExternalDsRef = { id: designSystemId, version: resolvedVersion };
    const nextRefs = [
      ...getWorkspaceDesignSystemRefs(manifest).filter((r) => r.id !== designSystemId),
      ref,
    ];
    const preMutationSha = await getHeadSha(entry.sandboxPath);
    try {
      await writeJsonAtomic(manifestPath, { ...manifest, designSystems: nextRefs });
      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: bind design system ${ref.id}@${ref.version}`,
      );
      return { workspaceId: id, designSystems: nextRefs, commitSha };
    } catch (error) {
      return await rollbackWorkspaceMutation(
        {
          sandboxPath: entry.sandboxPath,
          manifestPath,
          originalManifestRaw,
          preMutationSha,
        },
        error,
      );
    }
  }

  async unbindDesignSystem(
    id: string,
    designSystemId: string,
  ): Promise<{ workspaceId: string; designSystems: ExternalDsRef[]; commitSha: string }> {
    const entry = await this.requireWorkspaceEntry(id);
    assertValidDesignSystemId(designSystemId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const originalManifestRaw = await readFile(manifestPath, "utf8");
    const nextRefs = getWorkspaceDesignSystemRefs(manifest).filter((r) => r.id !== designSystemId);
    const nextApps = manifest.apps.map((app) => ({
      ...app,
      designSystems: app.designSystems.filter((dsId) => dsId !== designSystemId),
    }));
    const preMutationSha = await getHeadSha(entry.sandboxPath);
    try {
      await writeJsonAtomic(manifestPath, { ...manifest, designSystems: nextRefs, apps: nextApps });
      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: unbind design system ${designSystemId}`,
      );
      return { workspaceId: id, designSystems: nextRefs, commitSha };
    } catch (error) {
      return await rollbackWorkspaceMutation(
        {
          sandboxPath: entry.sandboxPath,
          manifestPath,
          originalManifestRaw,
          preMutationSha,
        },
        error,
      );
    }
  }

  async createApp(workspaceId: string, input: CreateAppInput): Promise<AppMutationResult> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const trimmedName = input.name.trim();
    if (!trimmedName) throw new Error("App name cannot be empty.");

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
      throw new Error(`App "${parsedApp.id}" already exists in workspace "${workspaceId}".`);
    }
    await validateAppDesignSystems(entry.sandboxPath, manifest, parsedApp.designSystems);

    const starterFiles = createAppStarterFiles(parsedApp.name);
    await Promise.all(
      Object.entries(starterFiles).map(([rel, content]) =>
        writeFileAtomic(path.join(entry.sandboxPath, "apps", parsedApp.id, rel), content),
      ),
    );

    const nextApps = [...manifest.apps, parsedApp];
    await writeJsonAtomic(manifestPath, { ...manifest, apps: nextApps });
    return { workspaceId, app: parsedApp, apps: nextApps };
  }

  async updateApp(
    workspaceId: string,
    appId: string,
    patch: UpdateAppInput,
  ): Promise<AppMutationResult> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const idx = manifest.apps.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error(`App "${appId}" not found in workspace "${workspaceId}".`);
    const existing = manifest.apps[idx];
    if (!existing) throw new Error(`App "${appId}" not found in workspace "${workspaceId}".`);
    const updated = AppConfigSchema.parse({
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.targets !== undefined ? { targets: patch.targets } : {}),
      ...(patch.designSystems !== undefined
        ? { designSystems: Array.from(new Set(patch.designSystems)) }
        : {}),
    });
    if (patch.designSystems !== undefined && updated.designSystems.length > 0) {
      await validateAppDesignSystems(entry.sandboxPath, manifest, updated.designSystems);
    }
    const nextApps = manifest.apps.map((a, i) => (i === idx ? updated : a));
    await writeJsonAtomic(manifestPath, { ...manifest, apps: nextApps });
    return { workspaceId, app: updated, apps: nextApps };
  }

  async deleteApp(workspaceId: string, appId: string): Promise<DeleteAppResult> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const manifest = await this.readManifest(entry.sandboxPath);
    const originalManifestRaw = await readFile(manifestPath, "utf8");
    if (!manifest.apps.some((a) => a.id === appId)) {
      throw new Error(`App "${appId}" not found in workspace "${workspaceId}".`);
    }
    const nextApps = manifest.apps.filter((a) => a.id !== appId);

    const canvasPath = path.join(entry.sandboxPath, "canvas.json");
    let nextCanvas: ReturnType<typeof CanvasDocumentSchema.parse> | null = null;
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
        nextCanvas = { ...canvas, pages: nextPages, frames: nextFrames };
      }
    }

    await writeJsonAtomic(manifestPath, { ...manifest, apps: nextApps });
    if (nextCanvas) {
      try {
        await writeJsonAtomic(canvasPath, nextCanvas);
      } catch (error) {
        try {
          await writeFileAtomic(manifestPath, originalManifestRaw);
        } catch (rollbackError) {
          throw rollbackFailureError(error, [rollbackError]);
        }
        throw error;
      }
    }

    return { workspaceId, deletedAppId: appId, apps: nextApps };
  }

  async previewUpgrade(
    workspaceId: string,
    designSystemId: string,
    targetVersion: string,
  ): Promise<WorkspaceUpgradePreview> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    assertValidDesignSystemId(designSystemId);
    const manifest = await this.readManifest(entry.sandboxPath);
    const currentRef = getWorkspaceDesignSystemRefs(manifest).find((r) => r.id === designSystemId);
    if (!currentRef) {
      throw new InvalidVersionError(
        `Workspace "${workspaceId}" does not reference DesignSystem "${designSystemId}".`,
      );
    }
    const normalizedTarget = normalizeVersion(targetVersion);
    const fromSnapshot = await readRegistrySnapshot(
      this.homeStore.homeDir,
      designSystemId,
      currentRef.version,
    );
    if (!fromSnapshot) throw new VersionNotFoundError(designSystemId, currentRef.version);
    const toSnapshot = await readRegistrySnapshot(
      this.homeStore.homeDir,
      designSystemId,
      normalizedTarget,
    );
    if (!toSnapshot) throw new VersionNotFoundError(designSystemId, normalizedTarget);

    return {
      workspaceId,
      designSystemId,
      currentVersion: currentRef.version,
      targetVersion: normalizedTarget,
      diff: diffDesignSystemSnapshots(fromSnapshot, toSnapshot),
    };
  }

  async upgradeDesignSystem(
    workspaceId: string,
    designSystemId: string,
    targetVersion: string,
  ): Promise<WorkspaceUpgradeResult> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    assertValidDesignSystemId(designSystemId);
    const manifestPath = path.join(entry.sandboxPath, "workspace.json");
    const originalManifestRaw = await readFile(manifestPath, "utf8");
    const manifest = WorkspaceManifestSchema.parse(JSON.parse(originalManifestRaw));
    const refs = getWorkspaceDesignSystemRefs(manifest);
    const targetRef = refs.find((r) => r.id === designSystemId);
    if (!targetRef) {
      throw new InvalidVersionError(
        `Workspace "${workspaceId}" does not reference DesignSystem "${designSystemId}".`,
      );
    }
    const normalizedTarget = normalizeVersion(targetVersion);
    if (normalizedTarget === targetRef.version) {
      throw new InvalidVersionError(
        `Workspace "${workspaceId}" is already pinned to ${targetRef.id}@${normalizedTarget}.`,
      );
    }
    const toSnapshot = await readRegistrySnapshot(
      this.homeStore.homeDir,
      designSystemId,
      normalizedTarget,
    );
    if (!toSnapshot) throw new VersionNotFoundError(designSystemId, normalizedTarget);

    const preUpgradeSha = await getHeadSha(entry.sandboxPath);
    const nextRefs = refs.map((r) =>
      r.id === targetRef.id ? { id: r.id, version: normalizedTarget } : r,
    );
    try {
      await writeJsonAtomic(manifestPath, { ...manifest, designSystems: nextRefs });
      await this.faultInjection?.afterManifestBeforeCommit?.();
      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: upgrade design system ${targetRef.id} from v${targetRef.version} to v${normalizedTarget}`,
      );
      return {
        workspaceId,
        designSystemId: targetRef.id,
        fromVersion: targetRef.version,
        toVersion: normalizedTarget,
        commitSha,
      };
    } catch (error) {
      return await rollbackWorkspaceMutation(
        {
          sandboxPath: entry.sandboxPath,
          manifestPath,
          originalManifestRaw,
          preMutationSha: preUpgradeSha,
        },
        error,
      );
    }
  }

  /**
   * Validate a local DesignSystem directory inside the workspace.
   */
  async validateLocalDesignSystem(
    workspaceId: string,
    dsId?: string,
  ): Promise<{ valid: boolean; issues: ValidationIssue[] }> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const dsRoot = path.join(entry.sandboxPath, "design-systems");
    if (!dsId) {
      const dirs = existsSync(dsRoot) ? await readdir(dsRoot, { withFileTypes: true }) : [];
      const target = dirs.find((d) => d.isDirectory() && !d.name.startsWith("."));
      if (!target) throw new DesignSystemNotFoundError(dsId ?? "<none>");
      dsId = target.name;
    } else {
      dsId = assertValidDesignSystemId(dsId);
    }
    const dsDir = path.join(dsRoot, dsId);
    if (!existsSync(dsDir)) throw new DesignSystemNotFoundError(dsId);
    const result = await validateDesignSystemDir(dsDir);
    return { valid: result.valid, issues: result.issues };
  }

  /**
   * List local DesignSystem ids inside a workspace sorted by id.
   */
  async listLocalDesignSystemIds(workspaceId: string): Promise<string[]> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    return listLocalDesignSystemIdsInDir(entry.sandboxPath);
  }

  /**
   * Resolve the local DesignSystem directory inside a workspace, auto-selecting when the
   * workspace contains exactly one local DesignSystem.
   */
  async resolveLocalDesignSystemTarget(
    workspaceId: string,
    requestedDsId?: string,
  ): Promise<LocalDesignSystemTarget> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const dsRoot = path.join(entry.sandboxPath, "design-systems");
    if (requestedDsId !== undefined) {
      if (!DesignSystemIdSchema.safeParse(requestedDsId).success) {
        throw new InvalidDesignSystemIdError(requestedDsId);
      }
      const dsDir = path.join(dsRoot, requestedDsId);
      if (!existsSync(path.join(dsDir, "ds.json"))) {
        throw new DesignSystemNotFoundError(requestedDsId);
      }
      return {
        workspaceId,
        workspaceDir: entry.sandboxPath,
        dsId: requestedDsId,
        dsDir,
      };
    }
    const dsIds = await listLocalDesignSystemIdsInDir(entry.sandboxPath);
    if (dsIds.length === 0) {
      throw new DesignSystemNotFoundError("<none>");
    }
    if (dsIds.length > 1) {
      throw new MurasakiError(
        "AMBIGUOUS_DESIGN_SYSTEM",
        `Workspace "${workspaceId}" contains multiple local DesignSystems (${dsIds.join(
          ", ",
        )}); pass dsId explicitly.`,
        { workspaceId, dsIds },
      );
    }
    const dsId = dsIds[0] as string;
    const dsDir = path.join(dsRoot, dsId);
    if (!existsSync(path.join(dsDir, "ds.json"))) {
      throw new DesignSystemNotFoundError(dsId);
    }
    return {
      workspaceId,
      workspaceDir: entry.sandboxPath,
      dsId,
      dsDir,
    };
  }

  /**
   * Deterministically preview the release metadata (diff, summary, recommended bump, next version)
   * for a workspace-local DesignSystem against its latest published Registry snapshot.
   */
  async previewLocalDesignSystemRelease(
    workspaceId: string,
    requestedDsId?: string,
    bump: ReleaseBumpKind = "minor",
  ): Promise<LocalDesignSystemReleasePreview> {
    const target = await this.resolveLocalDesignSystemTarget(workspaceId, requestedDsId);
    const validation = await validateDesignSystemDir(target.dsDir);
    if (!validation.valid || !validation.snapshot) {
      throw new DesignSystemValidationError(target.dsId, validation.issues, target.dsDir);
    }
    const latestVersion = await this.registryService.getLatestPublishedVersion(target.dsId);
    const previousSnapshot = latestVersion
      ? await readRegistrySnapshot(this.homeStore.homeDir, target.dsId, latestVersion)
      : null;
    if (latestVersion && !previousSnapshot) {
      throw new VersionNotFoundError(target.dsId, latestVersion);
    }
    const diff = diffDesignSystemSnapshots(previousSnapshot, validation.snapshot);
    const summary = generateReleaseSummary({
      dsName: validation.snapshot.manifest.name,
      diff,
      isFirstRelease: latestVersion === null,
    });
    const notes = [...summary.breaking, ...summary.notes].join("; ");
    const nextVersion = await this.registryService.computeNextVersion(target.dsId, bump);
    return {
      workspaceId: target.workspaceId,
      workspaceDir: target.workspaceDir,
      dsId: target.dsId,
      dsDir: target.dsDir,
      latestVersion,
      nextVersion,
      recommendedBump: summary.recommendedBump,
      title: summary.title,
      notes,
      summary,
      diff,
    };
  }

  /**
   * Publish a local workspace DesignSystem into the global SemVer Registry.
   */
  async publishLocalDesignSystem(
    workspaceId: string,
    dsId: string,
    bump: "patch" | "minor" | "major",
    options: { title?: string; notes?: string } = {},
  ) {
    const target = await this.resolveLocalDesignSystemTarget(workspaceId, dsId);
    let title = options.title?.trim() || undefined;
    let notes = options.notes?.trim() || undefined;
    if (!title || !notes) {
      const preview = await this.previewLocalDesignSystemRelease(workspaceId, target.dsId, bump);
      if (!title) title = preview.title;
      if (!notes) notes = preview.notes;
    }
    return this.registryService.publish({
      workspaceId,
      dsId: target.dsId,
      bump,
      ...(title ? { title } : {}),
      ...(notes ? { notes } : {}),
    });
  }

  /**
   * Read a source or specimen file inside a local workspace DesignSystem with strict traversal protection.
   */
  async readLocalDsSourceFile(workspaceId: string, dsId: string, relPath: string): Promise<string> {
    const entry = await this.requireWorkspaceEntry(workspaceId);
    assertValidDesignSystemId(dsId);
    const dsDir = path.join(entry.sandboxPath, "design-systems", dsId);
    const clean = relPath.replace(/^\/+/, "").replace(/\\/g, "/");
    const rootAbs = path.resolve(dsDir);
    const abs = path.resolve(rootAbs, clean);
    const rel = path.relative(rootAbs, abs);
    if (!clean || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new InvalidDesignSystemIdError(`Invalid source file path "${relPath}".`);
    }
    const realRoot = await realpath(rootAbs);
    const realAbs = await realpath(abs);
    const realRel = path.relative(realRoot, realAbs);
    if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new InvalidDesignSystemIdError(`Invalid source file path "${relPath}".`);
    }
    return readFile(realAbs, "utf8");
  }

  /**
   * Export DTCG tokens (workspace merged or a specific Registry DS version) in 5 target formats.
   */
  async exportTokens(
    workspaceId: string,
    format: TokenExportFormat,
    options: { dsId?: string; version?: string; appId?: string } = {},
  ): Promise<string> {
    assertValidWorkspaceId(workspaceId);
    if (options.dsId && options.version) {
      const snapshot = await readRegistrySnapshot(
        this.homeStore.homeDir,
        options.dsId,
        options.version,
      );
      if (!snapshot) throw new VersionNotFoundError(options.dsId, options.version);
      return exportDtcgTokens(snapshot.tokens, format);
    }
    const entry = await this.requireWorkspaceEntry(workspaceId);
    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir: entry.sandboxPath,
      appId: options.appId,
      homeDir: this.homeStore.homeDir,
    });
    return exportDtcgTokens(resolved.snapshot.tokens, format);
  }

  async exportWorkspace(
    id: string,
    outputDir: string,
    options: { sourceDirOverride?: string } = {},
  ): Promise<ExportWorkspaceResult> {
    assertValidWorkspaceId(id);
    const inspection = await this.inspect(id, options.sourceDirOverride);
    const resolvedOut = path.resolve(outputDir);
    const sourceDir = path.resolve(inspection.sandboxPath);
    const protectedPaths = [
      this.homeStore.homeDir,
      this.homeStore.getWorkspacesRootDir(),
      sourceDir,
      this.homeStore.getWorkspaceDir(id),
      this.homeStore.getTrashedWorkspaceDir(id),
    ];
    for (const protectedPath of protectedPaths) {
      const resolvedProtected = path.resolve(protectedPath);
      if (isSameOrAncestorPath(resolvedOut, resolvedProtected)) {
        throw new GovernanceError(
          "DANGEROUS_EXPORT_PATH",
          `Refusing to export workspace "${id}" to "${resolvedOut}": output directory must not equal or contain "${resolvedProtected}".`,
          { workspaceId: id, outputDir: resolvedOut, protectedPath: resolvedProtected },
        );
      }
    }
    const protectedStorageRoots = [
      this.homeStore.getWorkspacesRootDir(),
      this.homeStore.getTrashedWorkspacesRootDir(),
      this.homeStore.getGitStoresRootDir(),
      this.homeStore.getRegistryDesignSystemsRootDir(),
      path.dirname(this.homeStore.getStateDbPath()),
      path.dirname(this.homeStore.getRuntimeServersPath()),
    ];
    for (const storageRoot of protectedStorageRoots) {
      const resolvedStorageRoot = path.resolve(storageRoot);
      if (isSameOrAncestorPath(resolvedStorageRoot, resolvedOut)) {
        throw new GovernanceError(
          "DANGEROUS_EXPORT_PATH",
          `Refusing to export workspace "${id}" inside Murasaki storage directory "${resolvedStorageRoot}".`,
          { workspaceId: id, outputDir: resolvedOut, storageRoot: resolvedStorageRoot },
        );
      }
    }
    if (isSameOrAncestorPath(sourceDir, resolvedOut)) {
      throw new GovernanceError(
        "DANGEROUS_EXPORT_PATH",
        `Refusing to export workspace "${id}" into its own source directory "${sourceDir}".`,
        { workspaceId: id, outputDir: resolvedOut, sourceDir },
      );
    }
    await rm(resolvedOut, { recursive: true, force: true });
    await mkdir(resolvedOut, { recursive: true });

    const excluded = new Set([".git", ".murasaki", "node_modules", "dist"]);
    const entries = await readdir(inspection.sandboxPath);
    for (const item of entries) {
      if (excluded.has(item)) continue;
      await cp(path.join(inspection.sandboxPath, item), path.join(resolvedOut, item), {
        recursive: true,
      });
    }

    await exportStaticHtmlBundle({
      workspaceDir: inspection.sandboxPath,
      outDir: path.join(resolvedOut, "dist"),
      homeDir: this.homeStore.homeDir,
    });

    const refs = getWorkspaceDesignSystemRefs(inspection.manifest);
    const handoff = {
      schemaVersion: "1",
      exportedAt: new Date().toISOString(),
      workspace: {
        id: inspection.manifest.id,
        name: inspection.manifest.name,
        runtime: inspection.manifest.runtime ?? "murasaki-ui-sdk",
        pages: inspection.pages,
      },
      designSystems: refs,
      acceptedDdrs: inspection.localDdrs.filter((d) => d.status === "Accepted"),
    };
    const handoffPath = path.join(resolvedOut, "HANDOFF.json");
    await writeJsonAtomic(handoffPath, handoff);

    const exportedFiles = await listRelativeFiles(resolvedOut);
    return { workspaceId: id, outputDir: resolvedOut, exportedFiles, handoffPath };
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
