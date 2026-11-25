import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import type { DesignSystemDiff } from "../design-system/diff.js";
import { compileDesignSystemLlmsTxt } from "../design-system/llms-compiler.js";
import { DesignSystemService } from "../design-system/service.js";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import {
  InvalidProjectIdError,
  InvalidVersionError,
  ProjectAlreadyExistsError,
  ProjectNotFoundError,
  UnreleasedDesignSystemError,
} from "../errors.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { commitAll, getHeadSha, initRepo, resetMixed } from "../infra/git-sandbox.js";
import { HomeStore } from "../registry/home-store.js";
import { WorkspaceCompiler } from "../runtime/workspace-compiler.js";
import { type Ddr, DdrIndexSchema, type DesignSystemSnapshot } from "../schemas/design-system.js";
import {
  type ExceptionLedger,
  ExceptionLedgerSchema,
  type GovernanceProposal,
  ProjectIdSchema,
  type ProjectManifest,
  ProjectManifestSchema,
  ProposalsIndexSchema,
} from "../schemas/project.js";
import { writeStarterProject } from "./templates.js";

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
  designSystemId: string;
  designSystemVersion?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  sandboxPath: string;
  runtime: "palladio-ui-sdk";
  designSystem: {
    id: string;
    version: string;
    tag: string;
  };
  activeDraft: string | null;
  createdAt: string;
}

export interface ProjectInspection {
  manifest: ProjectManifest;
  sandboxPath: string;
  pages: string[];
  designSystemSnapshot: DesignSystemSnapshot;
  localDdrs: Ddr[];
  exceptions: ExceptionLedger["exceptions"];
  proposals: GovernanceProposal[];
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
 * Core service owning isolated pure-UI Project sandboxes, DesignSystem version pinning,
 * upgrade impact preview, atomic version upgrades, and clean pure-UI workspace export.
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

  async requireProjectEntry(id: string) {
    const entry = await this.homeStore.getProjectEntry(id);
    if (!entry || !existsSync(entry.sandboxPath)) {
      throw new ProjectNotFoundError(id);
    }
    return entry;
  }

  async readManifest(sandboxPath: string): Promise<ProjectManifest> {
    const raw = await readJsonFile(path.join(sandboxPath, "palladio.project.json"));
    return ProjectManifestSchema.parse(raw);
  }

  async init(input: InitProjectInput): Promise<ProjectSummary> {
    const idCheck = ProjectIdSchema.safeParse(input.id);
    if (!idCheck.success) {
      throw new InvalidProjectIdError(input.id);
    }

    const id = idCheck.data;
    const existing = await this.homeStore.getProjectEntry(id);
    const sandboxPath = this.homeStore.getProjectSandboxDir(id);
    if (existing || existsSync(sandboxPath)) {
      throw new ProjectAlreadyExistsError(id);
    }

    // Resolve and pin an immutable released DesignSystem version
    const dsInspectCurrent = await this.designSystemService.inspect(input.designSystemId);
    const targetVersion =
      input.designSystemVersion ?? dsInspectCurrent.snapshot.manifest.currentVersion;
    if (!targetVersion) {
      throw new UnreleasedDesignSystemError(input.designSystemId);
    }

    const pinned = await this.designSystemService.inspect(input.designSystemId, {
      version: targetVersion,
    });
    const resolvedVersion = pinned.version ?? targetVersion;
    const resolvedTag = pinned.tag ?? `v${resolvedVersion}`;
    const createdAt = new Date().toISOString();
    const description = input.description?.trim() ?? "";

    try {
      await mkdir(sandboxPath, { recursive: true });
      await writeStarterProject(sandboxPath, {
        id,
        name: input.name,
        description,
        createdAt,
        designSystemId: input.designSystemId,
        designSystemVersion: resolvedVersion,
        designSystemTag: resolvedTag,
        snapshot: pinned.snapshot,
      });

      await initRepo(sandboxPath);
      await commitAll(
        sandboxPath,
        `chore: initialize project ${id} pinned to ${input.designSystemId}@${resolvedVersion}`,
      );
      await this.faultInjection?.afterInitBeforeRegister?.();

      await this.homeStore.registerProject({
        id,
        name: input.name,
        sandboxPath,
        designSystemId: input.designSystemId,
        designSystemVersion: resolvedVersion,
        createdAt,
      });

      return {
        id,
        name: input.name,
        description,
        sandboxPath,
        runtime: "palladio-ui-sdk",
        designSystem: {
          id: input.designSystemId,
          version: resolvedVersion,
          tag: resolvedTag,
        },
        activeDraft: null,
        createdAt,
      };
    } catch (error) {
      await this.homeStore.unregisterProject(id).catch(() => undefined);
      await rm(sandboxPath, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async list(): Promise<ProjectSummary[]> {
    const entries = await this.homeStore.listProjectEntries();
    const results: ProjectSummary[] = [];

    for (const entry of entries) {
      const manifest = await this.readManifest(entry.sandboxPath);
      results.push({
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        sandboxPath: entry.sandboxPath,
        runtime: manifest.runtime ?? "palladio-ui-sdk",
        designSystem: manifest.designSystem,
        activeDraft: manifest.activeDraft,
        createdAt: manifest.createdAt,
      });
    }

    return results;
  }

  async inspect(id: string, targetDirOverride?: string): Promise<ProjectInspection> {
    const entry = await this.requireProjectEntry(id);
    const rootDir = targetDirOverride ?? entry.sandboxPath;
    const manifest = await this.readManifest(rootDir);
    const pages = await listPageFiles(rootDir);
    const designSystemSnapshot = await readJsonFile<DesignSystemSnapshot>(
      path.join(rootDir, "src", "design-system", "snapshot.json"),
    );
    const localDdrs = DdrIndexSchema.parse(
      await readJsonFile(path.join(rootDir, ".palladio", "ddr.json")),
    ).ddrs;
    const exceptions = ExceptionLedgerSchema.parse(
      await readJsonFile(path.join(rootDir, ".palladio", "exceptions.json")),
    ).exceptions;
    const proposals = ProposalsIndexSchema.parse(
      await readJsonFile(path.join(rootDir, ".palladio", "proposals.json")),
    ).proposals;

    return {
      manifest,
      sandboxPath: rootDir,
      pages,
      designSystemSnapshot,
      localDdrs,
      exceptions,
      proposals,
    };
  }

  async previewUpgrade(id: string, targetVersion: string): Promise<ProjectUpgradePreview> {
    const entry = await this.requireProjectEntry(id);
    const manifest = await this.readManifest(entry.sandboxPath);
    const normalizedTarget = semver.valid(targetVersion);
    if (!normalizedTarget) {
      throw new InvalidVersionError(`Invalid SemVer version "${targetVersion}".`, {
        targetVersion,
      });
    }

    const diff = await this.designSystemService.diffVersions(
      manifest.designSystem.id,
      manifest.designSystem.version,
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
        if (content.includes(`<${pascal}`) || content.includes(`/${pascal}`)) {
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
      designSystemId: manifest.designSystem.id,
      currentVersion: manifest.designSystem.version,
      targetVersion: normalizedTarget,
      diff,
      affectedPages,
    };
  }

  async upgradeDesignSystem(id: string, targetVersion: string): Promise<ProjectUpgradeResult> {
    const entry = await this.requireProjectEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "palladio.project.json");
    const snapshotPath = path.join(entry.sandboxPath, "src", "design-system", "snapshot.json");
    const tokensCssPath = path.join(entry.sandboxPath, "src", "styles", "tokens.css");

    const originalManifestRaw = await readFile(manifestPath, "utf8");
    const originalSnapshotRaw = await readFile(snapshotPath, "utf8");
    const originalTokensCssRaw = await readFile(tokensCssPath, "utf8");

    const manifest = ProjectManifestSchema.parse(JSON.parse(originalManifestRaw));
    const pinnedTarget = await this.designSystemService.inspect(manifest.designSystem.id, {
      version: targetVersion,
    });
    const resolvedVersion = pinnedTarget.version ?? targetVersion;
    const resolvedTag = pinnedTarget.tag ?? `v${resolvedVersion}`;

    if (resolvedVersion === manifest.designSystem.version) {
      throw new InvalidVersionError(
        `Project "${id}" is already pinned to ${manifest.designSystem.id}@${resolvedVersion}.`,
      );
    }

    const preUpgradeSha = await getHeadSha(entry.sandboxPath);
    const nextManifest: ProjectManifest = {
      ...manifest,
      designSystem: {
        id: manifest.designSystem.id,
        version: resolvedVersion,
        tag: resolvedTag,
      },
    };
    const nextTokensCss = exportDtcgTokens(pinnedTarget.snapshot.tokens, "css");
    const nextLlmsTxt = compileDesignSystemLlmsTxt(pinnedTarget.snapshot);
    const llmsPath = path.join(entry.sandboxPath, "src", "design-system", "llms.txt");
    const originalLlmsRaw = existsSync(llmsPath) ? await readFile(llmsPath, "utf8") : null;

    try {
      await writeJsonAtomic(manifestPath, nextManifest);
      await writeJsonAtomic(snapshotPath, pinnedTarget.snapshot);
      await writeFileAtomic(tokensCssPath, nextTokensCss);
      await writeFileAtomic(llmsPath, nextLlmsTxt);

      await this.faultInjection?.afterManifestBeforeCommit?.();

      const commitSha = await commitAll(
        entry.sandboxPath,
        `chore: upgrade design system ${manifest.designSystem.id} from v${manifest.designSystem.version} to v${resolvedVersion}`,
      );

      await this.homeStore.registerProject({
        ...entry,
        designSystemVersion: resolvedVersion,
      });

      return {
        projectId: id,
        designSystemId: manifest.designSystem.id,
        fromVersion: manifest.designSystem.version,
        toVersion: resolvedVersion,
        commitSha,
      };
    } catch (error) {
      await resetMixed(entry.sandboxPath, preUpgradeSha).catch(() => undefined);
      await writeFileAtomic(manifestPath, originalManifestRaw).catch(() => undefined);
      await writeFileAtomic(snapshotPath, originalSnapshotRaw).catch(() => undefined);
      await writeFileAtomic(tokensCssPath, originalTokensCssRaw).catch(() => undefined);
      if (originalLlmsRaw !== null) {
        await writeFileAtomic(llmsPath, originalLlmsRaw).catch(() => undefined);
      }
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

    const excluded = new Set([".git", ".palladio", "node_modules", "dist"]);
    const entries = await readdir(inspection.sandboxPath);
    for (const item of entries) {
      if (excluded.has(item)) {
        continue;
      }
      await cp(path.join(inspection.sandboxPath, item), path.join(resolvedOut, item), {
        recursive: true,
      });
    }

    // Compile fresh zero-setup static HTML artifacts into <outputDir>/dist/
    const compiler = new WorkspaceCompiler({
      workspaceDir: inspection.sandboxPath,
      cacheRootDir: path.join(this.homeStore.homeDir, "runtime"),
    });
    const buildManifest = await compiler.compile();
    if (buildManifest.status === "ready" && existsSync(buildManifest.distDir)) {
      await cp(buildManifest.distDir, path.join(resolvedOut, "dist"), { recursive: true });
    }

    const acceptedGlobalDdrs = inspection.designSystemSnapshot.ddrs.filter(
      (d) => d.status === "Accepted",
    );
    const acceptedLocalDdrs = inspection.localDdrs.filter((d) => d.status === "Accepted");

    const handoff = {
      schemaVersion: "1",
      exportedAt: new Date().toISOString(),
      project: {
        id: inspection.manifest.id,
        name: inspection.manifest.name,
        runtime: inspection.manifest.runtime ?? "palladio-ui-sdk",
        pages: inspection.pages,
      },
      designSystem: {
        id: inspection.manifest.designSystem.id,
        version: inspection.manifest.designSystem.version,
        foundation: inspection.designSystemSnapshot.foundation,
        components: inspection.designSystemSnapshot.components.map((c) => ({
          id: c.id,
          name: c.name,
          variants: c.variants,
          usage: c.usage,
          targetMapping: c.targetMapping,
        })),
        patterns: inspection.designSystemSnapshot.patterns,
        exemplars: inspection.designSystemSnapshot.exemplars,
      },
      acceptedDdrs: [...acceptedGlobalDdrs, ...acceptedLocalDdrs],
      exceptions: inspection.exceptions,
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
