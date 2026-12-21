import { existsSync, readFileSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import {
  makeTreeWritableRecursive,
  readRegistrySnapshot,
  resolveWorkspaceDesignSystem,
} from "../design-system/resolver.js";
import { resolveDtcgTokens } from "../design-system/token-exporter.js";
import { validateDesignSystemDir } from "../design-system/validator.js";
import {
  DesignSystemNotFoundError,
  DesignSystemValidationError,
  InvalidDesignSystemIdError,
  InvalidVersionError,
  InvalidWorkspaceIdError,
} from "../errors.js";
import {
  type DesignAsset,
  DesignSystemIdSchema,
  type DesignSystemSnapshot,
  type DtcgTokenGroup,
  flattenDtcgTokens,
} from "../schemas/design-system.js";
import { WorkspaceIdSchema } from "../schemas/workspace.js";
import { HomeStore } from "./home-store.js";

export interface RegistryReleaseRecord {
  dsId: string;
  name: string;
  description: string;
  version: string;
  publishedAt: string;
  summary: unknown;
  snapshotDir: string;
}

export interface DsUpdateStatus {
  dsId: string;
  pinnedVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  latestRelease?: RegistryReleaseRecord;
}

export type DsQueryKind = "all" | "asset" | "token";

export interface DsQueryResultItem {
  kind: "asset" | "token";
  id: string;
  name: string;
  collectionId?: string;
  summary?: string;
  file: string;
  spec?: unknown;
}

export interface RegistryDesignSystemSummary {
  dsId: string;
  name: string;
  description: string;
  latestVersion: string | null;
  versions: string[];
  previewColors: string[];
  assetCount: number;
  tokenCount: number;
}

const EXCLUDED_SNAPSHOT_ENTRIES = new Set([
  ".git",
  "node_modules",
  "dist",
  ".vite",
  "release.json",
]);

function assertValidDsId(dsId: string): void {
  if (!DesignSystemIdSchema.safeParse(dsId).success) {
    throw new InvalidDesignSystemIdError(dsId);
  }
}

function assertValidWorkspaceId(workspaceId: string): void {
  if (!WorkspaceIdSchema.safeParse(workspaceId).success) {
    throw new InvalidWorkspaceIdError(workspaceId);
  }
}

function normalizeVersion(version: string): string {
  const normalized = semver.valid(version);
  if (!normalized) {
    throw new InvalidVersionError(`Invalid SemVer version "${version}".`, { version });
  }
  return normalized;
}

async function makeTreeReadOnly(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await makeTreeReadOnly(full);
    } else if (entry.isFile()) {
      try {
        await chmod(full, 0o444);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to make DesignSystem snapshot read-only at "${full}": ${message}`, {
          cause: error,
        });
      }
    }
  }
}

function extractPreviewColorsAndTokenCount(snapshotDir: string): {
  previewColors: string[];
  tokenCount: number;
} {
  const tokensPath = existsSync(path.join(snapshotDir, "tokens", "tokens.dtcg.json"))
    ? path.join(snapshotDir, "tokens", "tokens.dtcg.json")
    : path.join(snapshotDir, "tokens.json");
  if (!existsSync(tokensPath)) {
    return { previewColors: [], tokenCount: 0 };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(tokensPath, "utf8")) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse design tokens at "${tokensPath}": ${message}`, {
      cause: error,
    });
  }
  return extractColors(raw);
}

const COLOR_VALUE_RE =
  /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]+\))$/i;

function extractColors(tokens: unknown): { previewColors: string[]; tokenCount: number } {
  if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) {
    return { previewColors: [], tokenCount: 0 };
  }
  const tree = tokens as DtcgTokenGroup;
  const flat = flattenDtcgTokens(tree);
  const resolved = resolveDtcgTokens(tree);
  const colors: string[] = [];
  const seen = new Set<string>();
  for (const entry of resolved) {
    if (typeof entry.value !== "string") continue;
    const value = entry.value.trim();
    if (!COLOR_VALUE_RE.test(value)) continue;
    const norm = value.toLowerCase();
    if (!seen.has(norm) && colors.length < 4) {
      colors.push(value);
      seen.add(norm);
    }
  }
  return { previewColors: colors, tokenCount: flat.size };
}

/**
 * Global immutable SemVer Design System Registry.
 *
 * - No git tags and no `version` field stored inside workspace `ds.json`.
 * - Single source of truth is `~/.murasaki/registry/design-systems/<dsId>/<semver>/`.
 * - Monotonically increments from the latest published SemVer even if a workspace rolls back.
 */
export class DesignSystemRegistryService {
  readonly homeStore: HomeStore;
  private readonly publishQueues = new Map<string, Promise<unknown>>();

  constructor(options: { homeDir?: string } = {}) {
    this.homeStore = new HomeStore(options.homeDir);
  }

  async listPublishedVersions(dsId: string): Promise<RegistryReleaseRecord[]> {
    assertValidDsId(dsId);
    const dsRoot = this.homeStore.getRegistryDesignSystemDir(dsId);
    if (!existsSync(dsRoot)) return [];

    const entries = await readdir(dsRoot, { withFileTypes: true });
    const records: RegistryReleaseRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const valid = semver.valid(entry.name);
      if (!valid) continue;
      const snapshotDir = path.join(dsRoot, entry.name);
      const releaseJsonPath = path.join(snapshotDir, "release.json");
      let publishedAt = new Date(0).toISOString();
      let summary: unknown = null;
      let name = dsId;
      let description = "";
      if (existsSync(releaseJsonPath)) {
        let parsed: {
          name?: string;
          description?: string;
          publishedAt?: string;
          summary?: unknown;
        };
        try {
          parsed = JSON.parse(await readFile(releaseJsonPath, "utf8")) as typeof parsed;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Failed to parse release.json at "${releaseJsonPath}": ${message}`, {
            cause: error,
          });
        }
        if (typeof parsed.name === "string") name = parsed.name;
        if (typeof parsed.description === "string") description = parsed.description;
        if (parsed.publishedAt) publishedAt = parsed.publishedAt;
        if (parsed.summary !== undefined) summary = parsed.summary;
      }
      records.push({ dsId, name, description, version: valid, publishedAt, summary, snapshotDir });
    }

    return records.sort((a, b) => semver.rcompare(a.version, b.version));
  }

  async getLatestPublishedVersion(dsId: string): Promise<string | null> {
    const versions = await this.listPublishedVersions(dsId);
    return versions[0]?.version ?? null;
  }

  async readSnapshot(dsId: string, version: string): Promise<unknown> {
    return this.readSnapshotDir(dsId, version);
  }

  async readSnapshotDir(dsId: string, version: string): Promise<string> {
    assertValidDsId(dsId);
    const normalizedVersion = normalizeVersion(version);
    const dir = this.homeStore.getRegistryDesignSystemVersionDir(dsId, normalizedVersion);
    if (!existsSync(path.join(dir, "ds.json"))) {
      throw new DesignSystemNotFoundError(`${dsId}@${normalizedVersion}`);
    }
    return dir;
  }

  async computeNextVersion(dsId: string, bump: "patch" | "minor" | "major"): Promise<string> {
    const latest = await this.getLatestPublishedVersion(dsId);
    if (!latest) {
      return bump === "major" ? "1.0.0" : "0.1.0";
    }
    return semver.inc(latest, bump) ?? "0.1.0";
  }

  private async validateSourceDir(
    sourceDir: string,
    dsId: string,
  ): Promise<{ name: string; description: string }> {
    const result = await validateDesignSystemDir(sourceDir);
    if (!result.valid || !result.snapshot) {
      throw new DesignSystemValidationError(dsId, result.issues, sourceDir);
    }
    return {
      name: result.snapshot.manifest.name,
      description: result.snapshot.manifest.description,
    };
  }

  /**
   * Publish a local DesignSystem directory into the global immutable SemVer Registry.
   * Serialized per `dsId` via an in-process mutex queue to prevent concurrent version races.
   */
  async publish(input: {
    workspaceId: string;
    dsId: string;
    bump: "patch" | "minor" | "major";
    title?: string;
    notes?: string;
  }): Promise<RegistryReleaseRecord> {
    assertValidWorkspaceId(input.workspaceId);
    assertValidDsId(input.dsId);
    if (input.bump !== "patch" && input.bump !== "minor" && input.bump !== "major") {
      throw new InvalidVersionError(`Unsupported release bump "${String(input.bump)}".`, {
        bump: input.bump,
      });
    }
    const previous = this.publishQueues.get(input.dsId) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(() => this.publishNow(input));
    this.publishQueues.set(input.dsId, task);
    try {
      return await task;
    } finally {
      if (this.publishQueues.get(input.dsId) === task) {
        this.publishQueues.delete(input.dsId);
      }
    }
  }

  private async publishNow(input: {
    workspaceId: string;
    dsId: string;
    bump: "patch" | "minor" | "major";
    title?: string;
    notes?: string;
  }): Promise<RegistryReleaseRecord> {
    const sourceDir = path.join(
      this.homeStore.getWorkspaceDir(input.workspaceId),
      "design-systems",
      input.dsId,
    );
    if (!existsSync(sourceDir)) {
      throw new DesignSystemNotFoundError(input.dsId);
    }
    const manifest = await this.validateSourceDir(sourceDir, input.dsId);
    const nextVersion = await this.computeNextVersion(input.dsId, input.bump);
    const destDir = this.homeStore.getRegistryDesignSystemVersionDir(input.dsId, nextVersion);
    const tmpDir = `${destDir}.tmp-${process.pid}-${Date.now()}`;
    const publishedAt = new Date().toISOString();
    const summary: { title?: string; notes?: string } = {};
    if (input.title !== undefined) summary.title = input.title;
    if (input.notes !== undefined) summary.notes = input.notes;

    await rm(tmpDir, { recursive: true, force: true });
    await mkdir(tmpDir, { recursive: true });
    try {
      const items = await readdir(sourceDir);
      for (const item of items) {
        if (EXCLUDED_SNAPSHOT_ENTRIES.has(item)) continue;
        await cp(path.join(sourceDir, item), path.join(tmpDir, item), { recursive: true });
      }
      await writeFile(
        path.join(tmpDir, "release.json"),
        JSON.stringify(
          {
            dsId: input.dsId,
            name: manifest.name,
            description: manifest.description,
            version: nextVersion,
            publishedAt,
            summary,
          },
          null,
          2,
        ),
        "utf8",
      );
      await makeTreeReadOnly(tmpDir);
      await mkdir(path.dirname(destDir), { recursive: true });
      await rename(tmpDir, destDir);

      return {
        dsId: input.dsId,
        name: manifest.name,
        description: manifest.description,
        version: nextVersion,
        publishedAt,
        summary,
        snapshotDir: destDir,
      };
    } catch (error) {
      const cleanupErrors: unknown[] = [];
      try {
        await makeTreeWritableRecursive(tmpDir);
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      try {
        await rm(tmpDir, { recursive: true, force: true });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      if (cleanupErrors.length > 0) {
        const originalMessage = error instanceof Error ? error.message : String(error);
        const cleanupMessage = cleanupErrors
          .map((cleanupError) =>
            cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
          )
          .join("; ");
        throw new Error(
          `DesignSystem publish failed: ${originalMessage}; cleanup failed: ${cleanupMessage}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  async deleteSnapshot(dsId: string, version: string): Promise<void> {
    assertValidDsId(dsId);
    const normalizedVersion = normalizeVersion(version);
    const dir = this.homeStore.getRegistryDesignSystemVersionDir(dsId, normalizedVersion);
    if (!existsSync(dir)) return;
    await makeTreeWritableRecursive(dir);
    await rm(dir, { recursive: true, force: true });
  }

  async checkUpdateStatus(dsId: string, pinnedVersion: string): Promise<DsUpdateStatus> {
    assertValidDsId(dsId);
    const versions = await this.listPublishedVersions(dsId);
    const latest = versions[0];
    const hasUpdate =
      latest !== undefined &&
      semver.valid(pinnedVersion) !== null &&
      semver.gt(latest.version, pinnedVersion);
    return {
      dsId,
      pinnedVersion,
      latestVersion: latest?.version ?? null,
      hasUpdate,
      ...(latest ? { latestRelease: latest } : {}),
    };
  }

  /**
   * Aggregate every published DesignSystem for the Home `DesignSystemPicker`.
   */
  async listRegistryDesignSystems(): Promise<RegistryDesignSystemSummary[]> {
    const root = this.homeStore.getRegistryDesignSystemsRootDir();
    if (!existsSync(root)) return [];
    const dsDirs = await readdir(root, { withFileTypes: true });
    const results: RegistryDesignSystemSummary[] = [];
    for (const ds of dsDirs) {
      if (!ds.isDirectory() || ds.name.startsWith(".")) continue;
      if (!DesignSystemIdSchema.safeParse(ds.name).success) continue;
      const versions = await this.listPublishedVersions(ds.name);
      if (versions.length === 0) continue;
      const latest = versions[0];
      if (!latest) continue;
      const colors = extractPreviewColorsAndTokenCount(latest.snapshotDir);
      const snapshot = await validateDesignSystemDir(latest.snapshotDir);
      results.push({
        dsId: ds.name,
        name: snapshot.snapshot?.manifest.name ?? ds.name,
        description: snapshot.snapshot?.manifest.description ?? "",
        latestVersion: latest.version,
        versions: versions.map((v) => v.version),
        previewColors: colors.previewColors,
        assetCount: snapshot.snapshot?.assets.length ?? 0,
        tokenCount: colors.tokenCount,
      });
    }
    return results.sort((a, b) => a.dsId.localeCompare(b.dsId));
  }

  /**
   * Query the merged DesignSystem for a workspace, scoped by explicit `appId` binding when provided.
   * - `appId` filters strictly to `apps[appId].designSystems[]` (zero implicit inheritance).
   * - `dsId` narrows to a single source; `collectionId`/`kind`/`query` refine further.
   */
  async queryDesignSystem(input: {
    workspaceId: string;
    appId?: string;
    dsId?: string;
    collectionId?: string;
    kind?: DsQueryKind;
    query?: string;
  }): Promise<DsQueryResultItem[]> {
    assertValidWorkspaceId(input.workspaceId);
    if (input.dsId !== undefined) {
      assertValidDsId(input.dsId);
    }
    const q = input.query?.trim().toLowerCase() ?? "";
    const kind = input.kind ?? "all";
    const workspaceDir = this.homeStore.getWorkspaceDir(input.workspaceId);
    const wantDsId = input.dsId;
    let targetSnapshot: DesignSystemSnapshot | null = null;
    let resolved: Awaited<ReturnType<typeof resolveWorkspaceDesignSystem>> | null = null;

    if (wantDsId && !input.appId) {
      const localDsDir = path.join(workspaceDir, "design-systems", wantDsId);
      if (existsSync(path.join(localDsDir, "ds.json"))) {
        // Local workspace DesignSystem always wins over a same-id external binding.
        const validation = await validateDesignSystemDir(localDsDir);
        if (!validation.valid || !validation.snapshot) {
          throw new DesignSystemValidationError(wantDsId, validation.issues, localDsDir);
        }
        targetSnapshot = validation.snapshot;
      } else {
        resolved = await resolveWorkspaceDesignSystem({
          workspaceDir,
          homeDir: this.homeStore.homeDir,
        });
        const hasBoundLayer = resolved.sources.some((source) => source.id === wantDsId);
        if (!hasBoundLayer) {
          // Fall back to the latest immutable snapshot in the global SemVer Registry.
          const versions = await this.listPublishedVersions(wantDsId);
          const latest = versions[0];
          if (latest) {
            targetSnapshot = await readRegistrySnapshot(
              this.homeStore.homeDir,
              wantDsId,
              latest.version,
            );
          }
          if (!targetSnapshot) return [];
        }
      }
    } else {
      resolved = await resolveWorkspaceDesignSystem({
        workspaceDir,
        appId: input.appId,
        homeDir: this.homeStore.homeDir,
      });
    }

    let assetItems: Array<{ asset: DesignAsset; sourceId: string }> = [];
    let tokenEntries: Array<{ tokenPath: string; value: unknown; sourceId: string | undefined }> =
      [];
    if (targetSnapshot) {
      const snapshot = targetSnapshot;
      const sourceId = wantDsId ?? "";
      assetItems = snapshot.assets.map((asset) => ({ asset, sourceId }));
      tokenEntries = Array.from(flattenDtcgTokens(snapshot.tokens).entries()).map(
        ([tokenPath, leaf]) => ({ tokenPath, value: leaf.$value, sourceId }),
      );
    } else if (resolved) {
      const resolvedSystem = resolved;
      assetItems = resolvedSystem.assets.map((asset) => ({
        asset,
        sourceId: asset.sourceId,
      }));
      tokenEntries = Array.from(flattenDtcgTokens(resolvedSystem.snapshot.tokens).entries()).map(
        ([tokenPath, leaf]) => ({
          tokenPath,
          value: leaf.$value,
          sourceId: resolvedSystem.tokenSources[tokenPath]?.sourceId,
        }),
      );
    }

    const results: DsQueryResultItem[] = [];

    if (kind === "all" || kind === "asset") {
      for (const { asset: a, sourceId } of assetItems) {
        if (wantDsId && sourceId !== wantDsId) continue;
        if (input.collectionId && a.collectionId !== input.collectionId) continue;
        if (q) {
          const haystack =
            `${a.id} ${a.name} ${a.description} ${JSON.stringify(a.specimen ?? "")}`.toLowerCase();
          if (!haystack.includes(q)) continue;
        }
        const specimenFile =
          a.specimen && typeof a.specimen === "object"
            ? ((a.specimen as { file?: string }).file ?? "")
            : "";
        results.push({
          kind: "asset",
          id: a.id,
          name: a.name,
          collectionId: a.collectionId,
          summary: a.description || undefined,
          file: a.sourceFile ?? specimenFile ?? "",
          spec: a,
        });
      }
    }

    if (kind === "all" || kind === "token") {
      for (const { tokenPath, value, sourceId } of tokenEntries) {
        if (wantDsId && sourceId !== wantDsId) continue;
        if (q && !tokenPath.toLowerCase().includes(q) && !String(value).toLowerCase().includes(q)) {
          continue;
        }
        results.push({
          kind: "token",
          id: tokenPath,
          name: tokenPath,
          summary: String(value),
          file: "tokens/tokens.dtcg.json",
          spec: { path: tokenPath, value },
        });
      }
    }

    return results;
  }
}
