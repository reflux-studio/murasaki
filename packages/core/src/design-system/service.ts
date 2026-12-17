import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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
import { isEnoentError } from "../infra/fs-errors.js";
import {
  commitAll,
  countCommitsBetween,
  createAnnotatedTag,
  deleteTag,
  exportTreeAtRef,
  getHeadSha,
  hasWorkingChanges,
  initRepo,
  listAllFilesAtRef,
  listFilesInDirAtRef,
  listTags,
  registerExternalGitDir,
  resetMixed,
  showFileAtRef,
  unregisterExternalGitDir,
} from "../infra/git-sandbox.js";
import { HomeStore, type TrashFilter } from "../registry/home-store.js";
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
  versions?: string[];
  previewColors?: string[];
  componentCount?: number;
  tokenCount?: number;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
}

async function computeDsUpdatedAt(sandboxPath: string, fallbackIso: string): Promise<string> {
  let latestMs = Date.parse(fallbackIso);
  if (Number.isNaN(latestMs)) latestMs = 0;
  const candidates = [
    sandboxPath,
    path.join(sandboxPath, "ds.json"),
    path.join(sandboxPath, "tokens", "tokens.dtcg.json"),
    path.join(sandboxPath, "components"),
    path.join(sandboxPath, "patterns"),
    path.join(sandboxPath, ".git", "logs", "HEAD"),
    path.join(sandboxPath, ".git", "index"),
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

const COLOR_VALUE_RE =
  /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]+\))$/i;

function extractPreviewColorsFromTokens(tokens: unknown): {
  previewColors: string[];
  tokenCount: number;
} {
  if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) {
    return { previewColors: [], tokenCount: 0 };
  }
  const flatMap = new Map<string, { type: string; value: unknown }>();
  const walk = (node: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$") || typeof v !== "object" || v === null || Array.isArray(v)) {
        continue;
      }
      const rec = v as Record<string, unknown>;
      const nextPath = prefix ? `${prefix}.${k}` : k;
      if ("$value" in rec) {
        flatMap.set(nextPath, { type: String(rec.$type ?? ""), value: rec.$value });
      } else {
        walk(rec, nextPath);
      }
    }
  };
  walk(tokens as Record<string, unknown>, "");

  const resolveValue = (val: unknown, visited = new Set<string>()): string | null => {
    if (typeof val !== "string") return null;
    const trimmed = val.trim();
    const match = /^\{([a-zA-Z0-9_.-]+)\}$/.exec(trimmed);
    if (match?.[1]) {
      if (visited.has(match[1]) || visited.size >= 8) return null;
      const target = flatMap.get(match[1]);
      if (!target) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(match[1]);
      return resolveValue(target.value, nextVisited);
    }
    return COLOR_VALUE_RE.test(trimmed) ? trimmed : null;
  };

  const colorEntries: Array<{ path: string; color: string }> = [];
  for (const [tokenPath, entry] of flatMap.entries()) {
    const resolved = resolveValue(entry.value);
    if (!resolved) continue;
    if (entry.type === "color" || COLOR_VALUE_RE.test(resolved)) {
      colorEntries.push({ path: tokenPath.toLowerCase(), color: resolved });
    }
  }

  const picked: string[] = [];
  const seenColors = new Set<string>();
  const pickByMatcher = (matcher: (p: string) => boolean) => {
    for (const item of colorEntries) {
      const norm = item.color.toLowerCase();
      if (!seenColors.has(norm) && matcher(item.path)) {
        picked.push(item.color);
        seenColors.add(norm);
        return;
      }
    }
  };

  pickByMatcher((p) =>
    /(?:^|[.-])(primary|brand|accent|blue600|blue500|indigo|violet|emerald600|teal)(?:[.-]|$)/.test(
      p,
    ),
  );
  pickByMatcher((p) =>
    /(?:^|[.-])(secondary|positive|success|emerald|amber|rose|orange|purple|status)(?:[.-]|$)/.test(
      p,
    ),
  );
  pickByMatcher((p) =>
    /(?:text\.primary|foreground|ink|slate900|slate950|gray900|neutral900|black)/.test(p),
  );
  pickByMatcher((p) =>
    /(?:bg\.canvas|bg\.surface|background|surface|canvas|card|white|slate50|slate100)/.test(p),
  );

  for (const item of colorEntries) {
    if (picked.length >= 4) break;
    const norm = item.color.toLowerCase();
    if (!seenColors.has(norm)) {
      picked.push(item.color);
      seenColors.add(norm);
    }
  }

  return { previewColors: picked, tokenCount: flatMap.size };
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
  listFilesInDir?: (relDir: string) => Promise<string[]>;
}): Promise<{ valid: boolean; issues: ValidationIssue[]; snapshot?: DesignSystemSnapshot }> {
  const preIssues: ValidationIssue[] = [];

  const [manifest, foundation, tokens, patterns, exemplars, ddrs] = await Promise.all([
    readJsonSafe(() => readers.readText("ds.json"), "manifest", "ds.json", preIssues),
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

  async function readOptionalJson(relPath: string): Promise<unknown> {
    try {
      const raw = await readers.readText(relPath);
      return JSON.parse(raw) as unknown;
    } catch (error) {
      if (isEnoentError(error)) return undefined;
      // Git `show <tag>:<path>` throws when an optional path doesn't exist in an older tag
      if (
        error instanceof Error &&
        /does not exist|exists on disk, but not in/i.test(error.message)
      ) {
        return undefined;
      }
      throw error;
    }
  }

  const [perceptual, motions, glossary, experiments] = await Promise.all([
    readOptionalJson("foundation/perceptual.json"),
    readOptionalJson("motions/index.json"),
    readOptionalJson("shared-language/glossary.json"),
    readOptionalJson("shared-language/experiments.json"),
  ]);

  const BUILTIN_COLLECTIONS = new Set(["components", "patterns", "exemplars", "motions"]);
  const collectionAssets: Array<{ file: string; collectionId: string; data: unknown }> = [];
  const declaredCollections =
    manifest &&
    typeof manifest === "object" &&
    !Array.isArray(manifest) &&
    Array.isArray((manifest as { collections?: unknown }).collections)
      ? ((manifest as { collections: Array<{ id?: unknown; dir?: unknown }> }).collections ?? [])
      : [];

  if (readers.listFilesInDir) {
    for (const col of declaredCollections) {
      const colId = typeof col?.id === "string" ? col.id.trim() : "";
      if (!colId || BUILTIN_COLLECTIONS.has(colId)) continue;
      const relDir =
        typeof col.dir === "string" && col.dir.trim().length > 0
          ? col.dir.trim().replace(/^\/+|\/+$/g, "")
          : `collections/${colId}`;
      const files = (await readers.listFilesInDir(relDir).catch(() => []))
        .filter((f) => f.endsWith(".json"))
        .sort();
      for (const relFile of files) {
        const data = await readJsonSafe(
          () => readers.readText(relFile),
          `collections:${colId}:${relFile}`,
          relFile,
          preIssues,
        );
        collectionAssets.push({ file: relFile, collectionId: colId, data });
      }
    }
  }

  const validated = validateDesignSystemSnapshot({
    manifest,
    foundation,
    perceptual,
    principlesMarkdown,
    tokens,
    components,
    patterns,
    exemplars,
    motions,
    collectionAssets,
    ddrs,
    glossary,
    experiments,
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
    listFilesInDir: async (relDir) => {
      const target = path.join(sandboxPath, relDir);
      if (!existsSync(target)) return [];
      const entries = await readdir(target);
      return entries.map((entry) => `${relDir}/${entry}`);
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
    listFilesInDir: (relDir) => listFilesInDirAtRef(sandboxPath, tag, relDir).catch(() => []),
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

  async requireDesignSystemEntry(id: string, options: { allowTrashed?: boolean } = {}) {
    return this.requireEntry(id, options);
  }

  private ensureExternalGitRegistered(id: string, sandboxPath: string): string {
    const gitDir = this.homeStore.getGitStoreDir("design-system", id);
    if (existsSync(gitDir) && !existsSync(path.join(sandboxPath, ".git"))) {
      registerExternalGitDir(sandboxPath, gitDir);
    }
    return gitDir;
  }

  private async requireEntry(id: string, options: { allowTrashed?: boolean } = {}) {
    const entry = await this.homeStore.getDesignSystemEntry(id);
    if (!entry || !existsSync(entry.sandboxPath) || (!options.allowTrashed && entry.trashedAt)) {
      throw new DesignSystemNotFoundError(id);
    }
    this.ensureExternalGitRegistered(id, entry.sandboxPath);
    return entry;
  }

  async init(input: InitDesignSystemInput): Promise<DesignSystemSummary> {
    const idCheck = DesignSystemIdSchema.safeParse(input.id);
    if (!idCheck.success) {
      throw new InvalidDesignSystemIdError(input.id);
    }

    const id = idCheck.data;
    const existing = await this.homeStore.getDesignSystemEntry(id);
    const workspaceDir = this.homeStore.getDesignSystemWorkspaceDir(id);
    const sandboxPath = this.homeStore.getDesignSystemSandboxDir(id);
    if (existing || existsSync(workspaceDir)) {
      throw new DesignSystemAlreadyExistsError(id, { inTrash: Boolean(existing?.trashedAt) });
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

      const gitDir = this.homeStore.getGitStoreDir("design-system", id);
      await initRepo(sandboxPath, { gitDir });
      await commitAll(sandboxPath, "milestone: 初始化设计体系模板");
      await this.faultInjection?.afterRepoInitBeforeRegister?.();

      return {
        id,
        name: input.name,
        description,
        sandboxPath,
        currentVersion: null,
        releaseCount: 0,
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
    createdAt: string;
    trashedAt?: string;
  }): Promise<DesignSystemSummary> {
    try {
      const manifestRaw = await readFile(path.join(entry.sandboxPath, "ds.json"), "utf8");
      const manifest = JSON.parse(manifestRaw) as DesignSystemManifest;
      const versions = manifest.releases
        .map((r) => r.version)
        .filter((v) => semver.valid(v) !== null)
        .sort(semver.rcompare);

      let previewColors: string[] = [];
      let tokenCount = 0;
      const tokensPath = path.join(entry.sandboxPath, "tokens", "tokens.dtcg.json");
      if (existsSync(tokensPath)) {
        const tokensRaw = await readFile(tokensPath, "utf8");
        const extracted = extractPreviewColorsFromTokens(JSON.parse(tokensRaw) as unknown);
        previewColors = extracted.previewColors;
        tokenCount = extracted.tokenCount;
      }

      let componentCount = 0;
      const compDir = path.join(entry.sandboxPath, "components");
      if (existsSync(compDir)) {
        const compEntries = await readdir(compDir);
        componentCount = compEntries.filter((f) => f.endsWith(".component.json")).length;
      }

      const updatedAt = await computeDsUpdatedAt(entry.sandboxPath, manifest.createdAt);

      return {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        sandboxPath: entry.sandboxPath,
        currentVersion: manifest.currentVersion,
        releaseCount: manifest.releases.length,
        versions,
        previewColors,
        componentCount,
        tokenCount,
        createdAt: manifest.createdAt,
        updatedAt,
        ...(entry.trashedAt ? { trashedAt: entry.trashedAt } : {}),
      };
    } catch (error) {
      if (!entry.trashedAt) {
        throw error;
      }
      return {
        id: entry.id,
        name: entry.name,
        description: "",
        sandboxPath: entry.sandboxPath,
        currentVersion: null,
        releaseCount: 0,
        versions: [],
        previewColors: [],
        componentCount: 0,
        tokenCount: 0,
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
        trashedAt: entry.trashedAt,
      };
    }
  }

  private async allocateCopyId(sourceId: string, explicitId?: string): Promise<string> {
    if (explicitId) {
      const check = DesignSystemIdSchema.safeParse(explicitId);
      if (!check.success) {
        throw new InvalidDesignSystemIdError(explicitId);
      }
      const existing = await this.homeStore.getDesignSystemEntry(check.data);
      const wsDir = this.homeStore.getDesignSystemWorkspaceDir(check.data);
      if (existing || existsSync(wsDir)) {
        throw new DesignSystemAlreadyExistsError(check.data, {
          inTrash: Boolean(existing?.trashedAt),
        });
      }
      return check.data;
    }

    const base = `${sourceId}-copy`.slice(0, 56).replace(/-+$/, "");
    for (let i = 1; i <= 99; i += 1) {
      const candidate = i === 1 ? base : `${base}-${i}`.slice(0, 64);
      const check = DesignSystemIdSchema.safeParse(candidate);
      if (!check.success) continue;
      const existing = await this.homeStore.getDesignSystemEntry(check.data);
      const wsDir = this.homeStore.getDesignSystemWorkspaceDir(check.data);
      if (!existing && !existsSync(wsDir)) {
        return check.data;
      }
    }
    throw new DesignSystemAlreadyExistsError(`${sourceId}-copy`);
  }

  async rename(id: string, nextName: string): Promise<DesignSystemSummary> {
    const trimmed = nextName.trim();
    if (!trimmed) {
      throw new InvalidDesignSystemIdError("DesignSystem name cannot be empty.");
    }
    const entry = await this.requireEntry(id);
    const manifestPath = path.join(entry.sandboxPath, "ds.json");
    const rawManifest = JSON.parse(await readFile(manifestPath, "utf8")) as DesignSystemManifest;
    const updatedManifest: DesignSystemManifest = {
      ...rawManifest,
      name: trimmed,
    };
    await writeJsonAtomic(manifestPath, updatedManifest);
    return this.readSummaryFromEntry({ ...entry, name: trimmed });
  }

  async duplicate(
    sourceId: string,
    input?: { id?: string; name?: string; fromRef?: string },
  ): Promise<DesignSystemSummary> {
    const sourceEntry = await this.requireEntry(sourceId);
    const sourceSummary = await this.readSummaryFromEntry(sourceEntry);
    const newId = await this.allocateCopyId(sourceId, input?.id);
    const newName = input?.name?.trim() || `${sourceSummary.name} Copy`;
    const newWorkspaceDir = this.homeStore.getDesignSystemWorkspaceDir(newId);
    const newSandboxPath = this.homeStore.getDesignSystemSandboxDir(newId);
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

      const manifestPath = path.join(newSandboxPath, "ds.json");
      const rawManifest = JSON.parse(await readFile(manifestPath, "utf8")) as DesignSystemManifest;
      const nextManifest: DesignSystemManifest = {
        ...rawManifest,
        id: newId,
        name: newName,
        createdAt,
        currentVersion: null,
        releases: [],
      };
      await writeJsonAtomic(manifestPath, nextManifest);
      const newGitDir = this.homeStore.getGitStoreDir("design-system", newId);
      await initRepo(newSandboxPath, { gitDir: newGitDir });
      await commitAll(newSandboxPath, `milestone: 从「${rawManifest.name}」创建副本`);
      return this.readSummaryFromEntry({
        id: newId,
        name: newName,
        sandboxPath: newSandboxPath,
        createdAt,
      });
    } catch (error) {
      await rm(newWorkspaceDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async list(options: { trashed?: TrashFilter } = {}): Promise<DesignSystemSummary[]> {
    const entries = await this.homeStore.listDesignSystemEntries({ trashed: options.trashed });
    const summaries: DesignSystemSummary[] = [];

    for (const entry of entries) {
      summaries.push(await this.readSummaryFromEntry(entry));
    }

    summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return summaries;
  }

  async trash(id: string): Promise<DesignSystemSummary> {
    const updated = await this.homeStore.moveDesignSystemToTrash(id);
    if (!updated) {
      throw new DesignSystemNotFoundError(id);
    }
    return this.readSummaryFromEntry(updated);
  }

  async restore(id: string): Promise<DesignSystemSummary> {
    const updated = await this.homeStore.restoreDesignSystemFromTrash(id);
    if (!updated) {
      throw new DesignSystemNotFoundError(id);
    }
    return this.readSummaryFromEntry(updated);
  }

  async deletePermanently(
    id: string,
  ): Promise<{ id: string; deleted: boolean; removedStoreDirs: string[] }> {
    const entry = await this.homeStore.getDesignSystemEntry(id);
    if (!entry) {
      throw new DesignSystemNotFoundError(id);
    }

    unregisterExternalGitDir(entry.sandboxPath);
    const externalGitDir = this.homeStore.getGitStoreDir("design-system", id);
    const activeWorkspaceDir = this.homeStore.getDesignSystemWorkspaceDir(id);
    const trashWorkspaceDir = this.homeStore.getTrashedDesignSystemWorkspaceDir(id);
    for (const dir of new Set([
      activeWorkspaceDir,
      trashWorkspaceDir,
      entry.sandboxPath,
      externalGitDir,
    ])) {
      if (existsSync(dir)) {
        await this.makeTreeWritable(dir).catch(() => undefined);
        await rm(dir, { recursive: true, force: true });
      }
    }

    const removedStoreDirs: string[] = [];
    const storeRoot = this.homeStore.getDesignSystemStoreRootDir();
    if (existsSync(storeRoot)) {
      const entries = await readdir(storeRoot, { withFileTypes: true });
      for (const item of entries) {
        if (item.name.startsWith(`${id}@`)) {
          const fullPath = path.join(storeRoot, item.name);
          await this.makeTreeWritable(fullPath).catch(() => undefined);
          await rm(fullPath, { recursive: true, force: true });
          removedStoreDirs.push(item.name);
        }
      }
    }

    return {
      id,
      deleted: true,
      removedStoreDirs: removedStoreDirs.sort(),
    };
  }

  async validate(id: string, options: { dirOverride?: string } = {}): Promise<ValidationResult> {
    const entry = await this.requireEntry(id);
    const targetDir = options.dirOverride ?? entry.sandboxPath;
    const result = await readWorkingDirSnapshot(targetDir);
    const issues: ValidationIssue[] = [...result.issues];

    if (result.valid && result.snapshot) {
      const rootAbs = path.resolve(targetDir);
      const verifyTargetFile = (layer: string, itemPath: string, relFile: string) => {
        const clean = relFile.replace(/^\/+/, "");
        const abs = path.resolve(rootAbs, clean);
        const rel = path.relative(rootAbs, abs);
        if (!clean || rel.startsWith("..") || path.isAbsolute(rel) || !existsSync(abs)) {
          issues.push({
            layer,
            path: itemPath,
            message: `Referenced entry file "${relFile}" does not exist in DesignSystem directory.`,
          });
        }
      };

      for (const comp of result.snapshot.components) {
        if (comp.specimen?.file) {
          verifyTargetFile("components", `${comp.id}.specimen.file`, comp.specimen.file);
        }
        if (comp.sourceFile) {
          verifyTargetFile("components", `${comp.id}.sourceFile`, comp.sourceFile);
        }
      }
      for (const pat of result.snapshot.patterns) {
        if (pat.specimen?.file) {
          verifyTargetFile("patterns", `${pat.id}.specimen.file`, pat.specimen.file);
        }
      }
      for (const ex of result.snapshot.exemplars) {
        if (ex.specimen?.file) {
          verifyTargetFile("exemplars", `${ex.id}.specimen.file`, ex.specimen.file);
        }
      }
      for (const mot of result.snapshot.motions) {
        if (mot.specimen?.file) {
          verifyTargetFile("motions", `${mot.id}.specimen.file`, mot.specimen.file);
        }
      }
      const builtinColIds = new Set(["components", "patterns", "exemplars", "motions"]);
      for (const asset of result.snapshot.assets ?? []) {
        if (builtinColIds.has(asset.collectionId)) continue;
        if (asset.specimen?.file) {
          verifyTargetFile(
            `collections:${asset.collectionId}`,
            `${asset.id}.specimen.file`,
            asset.specimen.file,
          );
        }
        if (asset.sourceFile) {
          verifyTargetFile(
            `collections:${asset.collectionId}`,
            `${asset.id}.sourceFile`,
            asset.sourceFile,
          );
        }
      }
    }

    return {
      valid: result.valid && issues.length === 0,
      issues,
    };
  }

  async inspect(
    id: string,
    options: { version?: string; dirOverride?: string } = {},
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

    const targetDir = options.dirOverride ?? entry.sandboxPath;
    const loaded = await readWorkingDirSnapshot(targetDir);
    if (!loaded.valid || !loaded.snapshot) {
      throw new DesignSystemValidationError(id, loaded.issues);
    }

    const currentVersion = loaded.snapshot.manifest.currentVersion;
    return {
      id,
      sandboxPath: targetDir,
      source: "working",
      version: currentVersion,
      tag: currentVersion ? `v${currentVersion}` : null,
      snapshot: loaded.snapshot,
    };
  }

  /**
   * Read a source or specimen file inside a DesignSystem (working tree or released tag)
   * with strict path-traversal protection.
   */
  async readSourceFile(
    id: string,
    relPath: string,
    options: { version?: string } = {},
  ): Promise<string> {
    const entry = await this.requireEntry(id);
    const clean = relPath.replace(/^\/+/, "").replace(/\\/g, "/");
    const rootAbs = path.resolve(entry.sandboxPath);
    const abs = path.resolve(rootAbs, clean);
    const rel = path.relative(rootAbs, abs);
    if (!clean || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new InvalidDesignSystemIdError(`Invalid source file path "${relPath}".`);
    }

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
      return showFileAtRef(entry.sandboxPath, tag, rel.replace(/\\/g, "/"));
    }

    return readFile(abs, "utf8");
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

    if (manifest.currentVersion !== null) {
      const dirty = await hasWorkingChanges(entry.sandboxPath);
      const commitsSinceTag = await countCommitsBetween(
        entry.sandboxPath,
        `v${manifest.currentVersion}`,
        "HEAD",
      ).catch(() => 0);
      if (!dirty && commitsSinceTag === 0) {
        throw new NothingToReleaseError(id, manifest.currentVersion);
      }
    }

    const manifestPath = path.join(entry.sandboxPath, "ds.json");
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
      await this.ensureMaterializedRelease(id, targetVersion);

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

  /**
   * Materialize an immutable, read-only DesignSystem release snapshot into the global store
   * (`~/.murasaki/store/ds/<id>@<version>/`) so Projects reference upstream DS packages
   * out-of-tree like npm packages with zero file duplication and zero Git merge conflicts.
   */
  async ensureMaterializedRelease(id: string, version: string): Promise<string> {
    const entry = await this.requireEntry(id);
    const normalized = semver.valid(version);
    if (!normalized) {
      throw new InvalidVersionError(`Invalid SemVer version "${version}".`, { version });
    }
    const tag = `v${normalized}`;
    const storeDir = this.homeStore.getDesignSystemStoreDir(id, normalized);
    const markerPath = path.join(storeDir, ".murasaki-store-ready");
    if (existsSync(markerPath)) {
      return storeDir;
    }

    const tags = await listTags(entry.sandboxPath);
    if (!tags.includes(tag)) {
      throw new VersionNotFoundError(id, normalized);
    }

    const tmpDir = `${storeDir}.tmp-${process.pid}-${Date.now()}`;
    await rm(tmpDir, { recursive: true, force: true });
    await mkdir(tmpDir, { recursive: true });

    try {
      const files = await listAllFilesAtRef(entry.sandboxPath, tag);
      for (const rel of files) {
        const content = await showFileAtRef(entry.sandboxPath, tag, rel);
        const dest = path.join(tmpDir, rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, content, "utf8");
        await chmod(dest, 0o444).catch(() => undefined);
      }
      await writeFile(
        path.join(tmpDir, ".murasaki-store-ready"),
        JSON.stringify({ id, version: normalized, tag, materializedAt: new Date().toISOString() }),
        "utf8",
      );
      await chmod(path.join(tmpDir, ".murasaki-store-ready"), 0o444).catch(() => undefined);

      // Make any previous half-written dir removable, then replace atomically
      if (existsSync(storeDir)) {
        await this.makeTreeWritable(storeDir);
        await rm(storeDir, { recursive: true, force: true });
      }
      await mkdir(path.dirname(storeDir), { recursive: true });
      const { rename } = await import("node:fs/promises");
      await rename(tmpDir, storeDir);
      return storeDir;
    } catch (error) {
      await this.makeTreeWritable(tmpDir).catch(() => undefined);
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async makeTreeWritable(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    await chmod(dir, 0o755).catch(() => undefined);
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.makeTreeWritable(full);
      } else if (entry.isFile()) {
        await chmod(full, 0o644).catch(() => undefined);
      }
    }
  }

  async listVersions(id: string): Promise<ReleaseRecord[]> {
    const entry = await this.requireEntry(id);
    const manifestRaw = await readFile(path.join(entry.sandboxPath, "ds.json"), "utf8");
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

  async deleteDdr(id: string, ddrId: string): Promise<void> {
    const entry = await this.requireEntry(id);
    const ddrFile = path.join(entry.sandboxPath, "ddr", "index.json");
    if (!existsSync(ddrFile)) return;
    const raw = JSON.parse(await readFile(ddrFile, "utf8")) as unknown;
    const list = Array.isArray((raw as { ddrs?: unknown }).ddrs)
      ? ((raw as { ddrs: Array<{ id?: string }> }).ddrs ?? [])
      : [];
    const next = list.filter((item) => item?.id !== ddrId);
    if (next.length === list.length) return;
    await writeJsonAtomic(ddrFile, { ddrs: next });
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
