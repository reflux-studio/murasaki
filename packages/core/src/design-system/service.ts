import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import {
  DesignSystemAlreadyExistsError,
  DesignSystemNotFoundError,
  DesignSystemValidationError,
  InvalidDesignSystemIdError,
  InvalidVersionError,
  NothingToReleaseError,
  type ValidationIssue,
  VersionNotFoundError,
} from "../errors.js";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import {
  commitAll,
  createAnnotatedTag,
  deleteTag,
  getHeadSha,
  hasWorkingChanges,
  initRepo,
  listFilesInDirAtRef,
  listTags,
  resetMixed,
  showFileAtRef,
} from "../infra/git-sandbox.js";
import { HomeStore } from "../registry/home-store.js";
import {
  DesignSystemIdSchema,
  type DesignSystemManifest,
  type DesignSystemSnapshot,
  type ReleaseRecord,
} from "../schemas/design-system.js";
import { type DesignSystemDiff, diffDesignSystemSnapshots } from "./diff.js";
import { writeStarterDesignSystem } from "./templates.js";
import { type ValidationResult, validateDesignSystemSnapshot } from "./validator.js";

export type ReleaseBump = "patch" | "minor" | "major";

export interface DesignSystemFaultInjection {
  afterCommitBeforeTag?: () => Promise<void> | void;
  afterRepoInitBeforeRegister?: () => Promise<void> | void;
}

export interface DesignSystemServiceOptions {
  homeDir?: string;
  faultInjection?: DesignSystemFaultInjection;
}

export interface InitDesignSystemInput {
  id: string;
  name: string;
  description?: string;
}

export interface DesignSystemSummary {
  id: string;
  name: string;
  description: string;
  sandboxPath: string;
  currentVersion: string | null;
  releaseCount: number;
  createdAt: string;
}

export interface InspectDesignSystemResult {
  id: string;
  sandboxPath: string;
  source: "working" | "tag";
  version: string | null;
  tag: string | null;
  snapshot: DesignSystemSnapshot;
}

export interface ReleaseDesignSystemInput {
  version?: string;
  bump?: ReleaseBump;
  notes?: string;
}

export interface ReleaseDesignSystemResult {
  id: string;
  sandboxPath: string;
  version: string;
  tag: string;
  releasedAt: string;
  notes: string;
  commitSha: string;
}

async function readJsonSafe(
  readText: () => Promise<string>,
  layer: string,
  relPath: string,
  issues: ValidationIssue[],
): Promise<unknown> {
  let raw: string;
  try {
    raw = await readText();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({ layer, path: relPath, message: `Failed to read "${relPath}": ${message}` });
    return undefined;
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({ layer, path: relPath, message: `Invalid JSON in "${relPath}": ${message}` });
    return undefined;
  }
}

async function loadSnapshotFromReaders(readers: {
  readText: (relPath: string) => Promise<string>;
  listComponentFiles: () => Promise<string[]>;
}): Promise<{ valid: boolean; issues: ValidationIssue[]; snapshot?: DesignSystemSnapshot }> {
  const preIssues: ValidationIssue[] = [];

  const [manifest, foundation, tokens, patterns, exemplars, ddrs] = await Promise.all([
    readJsonSafe(
      () => readers.readText("palladio.ds.json"),
      "manifest",
      "palladio.ds.json",
      preIssues,
    ),
    readJsonSafe(
      () => readers.readText("foundation/foundation.json"),
      "foundation",
      "foundation/foundation.json",
      preIssues,
    ),
    readJsonSafe(
      () => readers.readText("tokens/tokens.dtcg.json"),
      "tokens",
      "tokens/tokens.dtcg.json",
      preIssues,
    ),
    readJsonSafe(
      () => readers.readText("patterns/index.json"),
      "patterns",
      "patterns/index.json",
      preIssues,
    ),
    readJsonSafe(
      () => readers.readText("exemplars/index.json"),
      "exemplars",
      "exemplars/index.json",
      preIssues,
    ),
    readJsonSafe(() => readers.readText("ddr/index.json"), "ddr", "ddr/index.json", preIssues),
  ]);

  let principlesMarkdown: unknown;
  try {
    principlesMarkdown = await readers.readText("foundation/principles.md");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    preIssues.push({
      layer: "foundation",
      path: "foundation/principles.md",
      message: `Failed to read "foundation/principles.md": ${message}`,
    });
  }

  let componentFiles: string[] = [];
  try {
    componentFiles = (await readers.listComponentFiles())
      .filter((f) => f.endsWith(".component.json"))
      .sort();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    preIssues.push({
      layer: "components",
      path: "components",
      message: `Failed to list components directory: ${message}`,
    });
  }

  const components = await Promise.all(
    componentFiles.map(async (relPath) => ({
      file: relPath,
      data: await readJsonSafe(
        () => readers.readText(relPath),
        `components:${relPath}`,
        relPath,
        preIssues,
      ),
    })),
  );

  const validated = validateDesignSystemSnapshot({
    manifest,
    foundation,
    principlesMarkdown,
    tokens,
    components,
    patterns,
    exemplars,
    ddrs,
  });

  if (preIssues.length > 0 || !validated.valid || !validated.snapshot) {
    return {
      valid: false,
      issues: [...preIssues, ...validated.issues],
    };
  }

  return validated;
}

async function readWorkingDirSnapshot(
  sandboxPath: string,
): Promise<{ valid: boolean; issues: ValidationIssue[]; snapshot?: DesignSystemSnapshot }> {
  return loadSnapshotFromReaders({
    readText: (relPath) => readFile(path.join(sandboxPath, relPath), "utf8"),
    listComponentFiles: async () => {
      const entries = await readdir(path.join(sandboxPath, "components"));
      return entries.map((entry) => `components/${entry}`);
    },
  });
}

async function readTagSnapshot(
  sandboxPath: string,
  tag: string,
): Promise<{ valid: boolean; issues: ValidationIssue[]; snapshot?: DesignSystemSnapshot }> {
  return loadSnapshotFromReaders({
    readText: (relPath) => showFileAtRef(sandboxPath, tag, relPath),
    listComponentFiles: () => listFilesInDirAtRef(sandboxPath, tag, "components"),
  });
}

/**
 * Core service owning DesignSystem Sandbox initialization, contract validation,
 * and atomic SemVer release transactions.
 */
export class DesignSystemService {
  readonly homeStore: HomeStore;
  private readonly faultInjection?: DesignSystemFaultInjection;

  constructor(options: DesignSystemServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.faultInjection = options.faultInjection;
  }

  private async requireEntry(id: string) {
    const entry = await this.homeStore.getDesignSystemEntry(id);
    if (!entry || !existsSync(entry.sandboxPath)) {
      throw new DesignSystemNotFoundError(id);
    }
    return entry;
  }

  async init(input: InitDesignSystemInput): Promise<DesignSystemSummary> {
    const idCheck = DesignSystemIdSchema.safeParse(input.id);
    if (!idCheck.success) {
      throw new InvalidDesignSystemIdError(input.id);
    }

    const id = idCheck.data;
    const existing = await this.homeStore.getDesignSystemEntry(id);
    const sandboxPath = this.homeStore.getDesignSystemSandboxDir(id);
    if (existing || existsSync(sandboxPath)) {
      throw new DesignSystemAlreadyExistsError(id);
    }

    const createdAt = new Date().toISOString();
    const description = input.description?.trim() ?? "";

    try {
      await mkdir(sandboxPath, { recursive: true });
      await writeStarterDesignSystem(sandboxPath, {
        id,
        name: input.name,
        description,
        createdAt,
      });

      const validation = await readWorkingDirSnapshot(sandboxPath);
      if (!validation.valid || !validation.snapshot) {
        throw new DesignSystemValidationError(id, validation.issues);
      }

      await initRepo(sandboxPath);
      await commitAll(sandboxPath, `chore: initialize design system ${id}`);
      await this.faultInjection?.afterRepoInitBeforeRegister?.();

      await this.homeStore.registerDesignSystem({
        id,
        name: input.name,
        sandboxPath,
        createdAt,
      });

      return {
        id,
        name: input.name,
        description,
        sandboxPath,
        currentVersion: null,
        releaseCount: 0,
        createdAt,
      };
    } catch (error) {
      await this.homeStore.unregisterDesignSystem(id).catch(() => undefined);
      await rm(sandboxPath, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async list(): Promise<DesignSystemSummary[]> {
    const entries = await this.homeStore.listDesignSystemEntries();
    const summaries: DesignSystemSummary[] = [];

    for (const entry of entries) {
      const manifestRaw = await readFile(path.join(entry.sandboxPath, "palladio.ds.json"), "utf8");
      const manifest = JSON.parse(manifestRaw) as DesignSystemManifest;
      summaries.push({
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        sandboxPath: entry.sandboxPath,
        currentVersion: manifest.currentVersion,
        releaseCount: manifest.releases.length,
        createdAt: manifest.createdAt,
      });
    }

    return summaries;
  }

  async validate(id: string): Promise<ValidationResult> {
    const entry = await this.requireEntry(id);
    const result = await readWorkingDirSnapshot(entry.sandboxPath);
    return {
      valid: result.valid,
      issues: result.issues,
    };
  }

  async inspect(
    id: string,
    options: { version?: string } = {},
  ): Promise<InspectDesignSystemResult> {
    const entry = await this.requireEntry(id);

    if (options.version) {
      const normalized = semver.valid(options.version);
      if (!normalized) {
        throw new InvalidVersionError(`Invalid SemVer version "${options.version}".`, {
          version: options.version,
        });
      }
      const tag = `v${normalized}`;
      const tags = await listTags(entry.sandboxPath);
      if (!tags.includes(tag)) {
        throw new VersionNotFoundError(id, normalized);
      }

      const loaded = await readTagSnapshot(entry.sandboxPath, tag);
      if (!loaded.valid || !loaded.snapshot) {
        throw new DesignSystemValidationError(id, loaded.issues);
      }

      return {
        id,
        sandboxPath: entry.sandboxPath,
        source: "tag",
        version: normalized,
        tag,
        snapshot: loaded.snapshot,
      };
    }

    const loaded = await readWorkingDirSnapshot(entry.sandboxPath);
    if (!loaded.valid || !loaded.snapshot) {
      throw new DesignSystemValidationError(id, loaded.issues);
    }

    const currentVersion = loaded.snapshot.manifest.currentVersion;
    return {
      id,
      sandboxPath: entry.sandboxPath,
      source: "working",
      version: currentVersion,
      tag: currentVersion ? `v${currentVersion}` : null,
      snapshot: loaded.snapshot,
    };
  }

  async release(
    id: string,
    input: ReleaseDesignSystemInput = {},
  ): Promise<ReleaseDesignSystemResult> {
    const entry = await this.requireEntry(id);
    const loaded = await readWorkingDirSnapshot(entry.sandboxPath);
    if (!loaded.valid || !loaded.snapshot) {
      throw new DesignSystemValidationError(id, loaded.issues);
    }

    const manifest = loaded.snapshot.manifest;
    const targetVersion = this.resolveTargetVersion(manifest.currentVersion, input);
    const tag = `v${targetVersion}`;

    const existingTags = await listTags(entry.sandboxPath);
    if (existingTags.includes(tag)) {
      throw new InvalidVersionError(`Release tag "${tag}" already exists for "${id}".`, {
        id,
        version: targetVersion,
      });
    }

    if (manifest.currentVersion !== null && !(await hasWorkingChanges(entry.sandboxPath))) {
      throw new NothingToReleaseError(id, manifest.currentVersion);
    }

    const manifestPath = path.join(entry.sandboxPath, "palladio.ds.json");
    const preReleaseSha = await getHeadSha(entry.sandboxPath);
    const originalManifestRaw = await readFile(manifestPath, "utf8");

    const releasedAt = new Date().toISOString();
    const notes = input.notes?.trim() ?? "";
    const nextManifest: DesignSystemManifest = {
      ...manifest,
      currentVersion: targetVersion,
      releases: [
        ...manifest.releases,
        {
          version: targetVersion,
          tag,
          releasedAt,
          notes,
        },
      ],
    };

    try {
      await writeJsonAtomic(manifestPath, nextManifest);
      const commitSha = await commitAll(entry.sandboxPath, `release: ${id} ${tag}`);
      await this.faultInjection?.afterCommitBeforeTag?.();
      await createAnnotatedTag(entry.sandboxPath, tag, `Release ${id} ${tag}`);

      return {
        id,
        sandboxPath: entry.sandboxPath,
        version: targetVersion,
        tag,
        releasedAt,
        notes,
        commitSha,
      };
    } catch (error) {
      await deleteTag(entry.sandboxPath, tag).catch(() => undefined);
      await resetMixed(entry.sandboxPath, preReleaseSha).catch(() => undefined);
      await writeFileAtomic(manifestPath, originalManifestRaw).catch(() => undefined);
      throw error;
    }
  }

  async listVersions(id: string): Promise<ReleaseRecord[]> {
    const entry = await this.requireEntry(id);
    const manifestRaw = await readFile(path.join(entry.sandboxPath, "palladio.ds.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as DesignSystemManifest;
    return [...manifest.releases].sort((a, b) => semver.compare(a.version, b.version));
  }

  async diffVersions(
    id: string,
    fromVersion: string,
    toVersion: string,
  ): Promise<DesignSystemDiff> {
    const [fromInspect, toInspect] = await Promise.all([
      this.inspect(id, { version: fromVersion }),
      this.inspect(id, { version: toVersion }),
    ]);

    return diffDesignSystemSnapshots(
      fromInspect.version ?? fromVersion,
      fromInspect.snapshot,
      toInspect.version ?? toVersion,
      toInspect.snapshot,
    );
  }

  private resolveTargetVersion(
    currentVersion: string | null,
    input: ReleaseDesignSystemInput,
  ): string {
    if (input.version !== undefined && input.bump !== undefined) {
      throw new InvalidVersionError("Specify either --version or --bump, not both.");
    }

    if (input.version !== undefined) {
      const normalized = semver.valid(input.version);
      if (!normalized) {
        throw new InvalidVersionError(`Invalid SemVer version "${input.version}".`, {
          version: input.version,
        });
      }
      if (currentVersion !== null && !semver.gt(normalized, currentVersion)) {
        throw new InvalidVersionError(
          `Target version "${normalized}" must be greater than current version "${currentVersion}".`,
          { currentVersion, targetVersion: normalized },
        );
      }
      return normalized;
    }

    if (currentVersion === null) {
      if (!input.bump) {
        return "0.1.0";
      }
      const initial = semver.inc("0.0.0", input.bump);
      if (!initial) {
        throw new InvalidVersionError(`Unable to compute initial bump "${input.bump}".`);
      }
      return initial;
    }

    const bumped = semver.inc(currentVersion, input.bump ?? "patch");
    if (!bumped) {
      throw new InvalidVersionError(
        `Unable to bump version "${currentVersion}" with "${input.bump ?? "patch"}".`,
      );
    }
    return bumped;
  }
}
