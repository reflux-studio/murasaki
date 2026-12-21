import { type Dirent, existsSync, readdirSync, statSync } from "node:fs";
import { chmod, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import {
  DesignSystemValidationError,
  InvalidDesignSystemIdError,
  InvalidVersionError,
} from "../errors.js";
import { readJsonFile } from "../infra/atomic-file.js";
import { isEnoentError } from "../infra/fs-errors.js";
import { resolveMurasakiHome } from "../registry/home-store.js";
import {
  type Ddr,
  DEFAULT_DESIGN_COLLECTIONS,
  DEFAULT_DESIGN_SYSTEM_FOUNDATION,
  type DesignAsset,
  type DesignCollection,
  DesignSystemIdSchema,
  type DesignSystemSnapshot,
  type DtcgTokenGroup,
  flattenDtcgTokens,
} from "../schemas/design-system.js";
import {
  type AppConfig,
  type ExternalDsRef,
  getWorkspaceDesignSystemRefs,
  WorkspaceManifestSchema,
} from "../schemas/workspace.js";
import { validateDesignSystemDir } from "./validator.js";

export interface DesignSystemSourceMeta {
  id: string;
  label: string;
  kind: "local" | "upstream";
  version?: string;
  rootDir: string;
  assetCount: number;
}

export interface LocalDesignSystemMeta {
  id: string;
  name: string;
  rootDir: string;
}

export interface ProvenanceTag {
  sourceId: string;
  sourceLabel: string;
  sourceKind: "local" | "upstream";
  sourceVersion?: string;
}

export interface ResolvedDesignAssetItem extends DesignAsset, ProvenanceTag {}
export interface ResolvedDdrItem extends Ddr, ProvenanceTag {}

export interface ResolvedTokenSourceInfo {
  sourceId: string;
  sourceLabel: string;
  sourceKind: "local" | "upstream";
  overrides?: {
    sourceId: string;
    sourceLabel: string;
    previousValue: string;
  };
}

export type UpstreamDesignSystemStatus = "active" | "detached";

export interface ResolvedWorkspaceDesignSystem {
  workspaceDir: string;
  hasLocalDesignSystem: boolean;
  localRootDir: string | null;
  localDesignSystems: LocalDesignSystemMeta[];
  upstreams: Array<{
    id: string;
    version: string;
    rootDir: string;
    status: UpstreamDesignSystemStatus;
  }>;
  missingUpstreams: ExternalDsRef[];
  sources: DesignSystemSourceMeta[];
  collections: DesignCollection[];
  snapshot: DesignSystemSnapshot;
  assets: ResolvedDesignAssetItem[];
  tokenSources: Record<string, ResolvedTokenSourceInfo>;
}

interface LayerData {
  sourceId: string;
  sourceLabel: string;
  sourceKind: "local" | "upstream";
  sourceVersion?: string;
  rootDir: string;
  snapshot: DesignSystemSnapshot;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function deepMergeTokens(
  base: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(incoming)) {
    if (
      isPlainRecord(val) &&
      !("$value" in val) &&
      isPlainRecord(result[key]) &&
      !("$value" in (result[key] as Record<string, unknown>))
    ) {
      result[key] = deepMergeTokens(result[key] as Record<string, unknown>, val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

export async function makeTreeWritableRecursive(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  try {
    await chmod(dir, 0o755);
  } catch (error) {
    if (!isEnoentError(error)) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to restore write permission on "${dir}": ${message}`, {
        cause: error,
      });
    }
    return;
  }
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isEnoentError(error)) return;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read directory "${dir}" while restoring permissions: ${message}`, {
      cause: error,
    });
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await makeTreeWritableRecursive(full);
    } else if (entry.isFile()) {
      try {
        await chmod(full, 0o644);
      } catch (error) {
        if (!isEnoentError(error)) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Failed to restore write permission on "${full}": ${message}`, {
            cause: error,
          });
        }
      }
    }
  }
}

async function readRegistryLayer(homeDir: string, ref: ExternalDsRef): Promise<LayerData | null> {
  if (!DesignSystemIdSchema.safeParse(ref.id).success) {
    throw new InvalidDesignSystemIdError(ref.id);
  }
  const normalizedVersion = semver.valid(ref.version);
  if (!normalizedVersion) {
    throw new InvalidVersionError(`Invalid SemVer version "${ref.version}".`, {
      version: ref.version,
    });
  }
  const dir = path.join(homeDir, "registry", "design-systems", ref.id, normalizedVersion);
  if (!existsSync(path.join(dir, "ds.json"))) return null;
  const result = await validateDesignSystemDir(dir);
  if (!result.valid || !result.snapshot) {
    throw new DesignSystemValidationError(ref.id, result.issues, dir);
  }
  return {
    sourceId: ref.id,
    sourceLabel: result.snapshot.manifest.name,
    sourceKind: "upstream",
    sourceVersion: normalizedVersion,
    rootDir: dir,
    snapshot: result.snapshot,
  };
}

async function readLocalLayer(dir: string, dsId: string): Promise<LayerData | null> {
  if (!existsSync(path.join(dir, "ds.json"))) return null;
  const result = await validateDesignSystemDir(dir);
  if (!result.valid || !result.snapshot) {
    throw new DesignSystemValidationError(dsId, result.issues, dir);
  }
  return {
    sourceId: dsId,
    sourceLabel: result.snapshot.manifest.name,
    sourceKind: "local",
    rootDir: dir,
    snapshot: result.snapshot,
  };
}

async function readLocalLayers(workspaceDir: string): Promise<{
  layers: LayerData[];
  metas: LocalDesignSystemMeta[];
}> {
  const localRoot = path.join(workspaceDir, "design-systems");
  if (!existsSync(localRoot)) {
    return { layers: [], metas: [] };
  }
  let entries: Dirent[];
  try {
    entries = await readdir(localRoot, { withFileTypes: true });
  } catch (error) {
    if (isEnoentError(error)) {
      return { layers: [], metas: [] };
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read local DesignSystem directory "${localRoot}": ${message}`, {
      cause: error,
    });
  }
  const dirNames = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();

  const layers: LayerData[] = [];
  const metas: LocalDesignSystemMeta[] = [];
  for (const dsId of dirNames) {
    const dir = path.join(localRoot, dsId);
    const layer = await readLocalLayer(dir, dsId);
    if (layer) {
      layers.push(layer);
      metas.push({ id: dsId, name: layer.sourceLabel, rootDir: dir });
    }
  }
  return { layers, metas };
}

/**
 * Resolve the effective, layered DesignSystem for a Workspace working tree.
 * - When `appId` is provided: STRICT explicit binding — only merges DS layers explicitly listed
 *   in `workspace.json#apps[appId].designSystems[]` (empty array = zero DS applied, no implicit inheritance).
 * - When `appId` is omitted: merges all workspace-available external DSes and local `design-systems/<dsId>/`.
 */
export async function resolveWorkspaceDesignSystem(options: {
  workspaceDir: string;
  appId?: string;
  homeDir?: string;
}): Promise<ResolvedWorkspaceDesignSystem> {
  const workspaceDir = path.resolve(options.workspaceDir);
  const homeDir = resolveMurasakiHome(options.homeDir);

  let refs: ExternalDsRef[] = [];
  let apps: AppConfig[] = [];
  const manifestPath = path.join(workspaceDir, "workspace.json");
  if (existsSync(manifestPath)) {
    let manifestRaw: unknown;
    try {
      manifestRaw = await readJsonFile(manifestPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to parse workspace.json at "${manifestPath}": ${message}`, {
        cause: error,
      });
    }
    let manifest: ReturnType<typeof WorkspaceManifestSchema.parse>;
    try {
      manifest = WorkspaceManifestSchema.parse(manifestRaw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid workspace.json at "${manifestPath}": ${message}`, { cause: error });
    }
    refs = getWorkspaceDesignSystemRefs(manifest);
    apps = manifest.apps ?? [];
  }

  const allAvailableLayers: LayerData[] = [];
  const upstreams: ResolvedWorkspaceDesignSystem["upstreams"] = [];
  const missingUpstreams: ExternalDsRef[] = [];

  for (const ref of refs) {
    const layer = await readRegistryLayer(homeDir, ref);
    if (!layer) {
      missingUpstreams.push(ref);
      continue;
    }
    upstreams.push({ id: ref.id, version: ref.version, rootDir: layer.rootDir, status: "active" });
    allAvailableLayers.push(layer);
  }

  const { layers: localLayers, metas: localDesignSystems } = await readLocalLayers(workspaceDir);
  allAvailableLayers.push(...localLayers);

  let layers: LayerData[];
  if (options.appId) {
    const app = apps.find((a) => a.id === options.appId);
    const explicitIds = app?.designSystems ?? [];
    const byId = new Map<string, LayerData>();
    for (const layer of allAvailableLayers) {
      byId.set(layer.sourceId, layer);
    }
    layers = explicitIds
      .map((id) => byId.get(id))
      .filter((layer): layer is LayerData => Boolean(layer));
  } else {
    layers = allAvailableLayers;
  }

  let mergedFoundation = layers[0]?.snapshot.foundation;
  let mergedPerceptual = layers.find((l) => l.snapshot.perceptual)?.snapshot.perceptual;
  let mergedTokens: Record<string, unknown> = {};
  const tokenSources: Record<string, ResolvedTokenSourceInfo> = {};
  const tokenFlatValues: Record<string, string> = {};
  const collectionMap = new Map<string, DesignCollection>();
  const assets: ResolvedDesignAssetItem[] = [];
  const ddrMap = new Map<string, ResolvedDdrItem>();
  const sources: DesignSystemSourceMeta[] = [];

  for (const layer of layers) {
    const snap = layer.snapshot;
    for (const col of snap.collections ?? []) {
      if (!collectionMap.has(col.id)) collectionMap.set(col.id, col);
    }
    if (snap.foundation) {
      mergedFoundation = snap.foundation;
    }
    if (snap.perceptual) {
      mergedPerceptual = snap.perceptual;
    }
    if (snap.tokens && Object.keys(snap.tokens).length > 0) {
      mergedTokens = deepMergeTokens(mergedTokens, snap.tokens as Record<string, unknown>);
      const flat = flattenDtcgTokens(snap.tokens);
      for (const [tokenPath, leaf] of flat.entries()) {
        const rawVal = typeof leaf.$value === "string" ? leaf.$value : JSON.stringify(leaf.$value);
        const prevSource = tokenSources[tokenPath];
        const prevValue = tokenFlatValues[tokenPath];
        tokenSources[tokenPath] = {
          sourceId: layer.sourceId,
          sourceLabel: layer.sourceLabel,
          sourceKind: layer.sourceKind,
          ...(prevSource && prevSource.sourceId !== layer.sourceId && prevValue !== undefined
            ? {
                overrides: {
                  sourceId: prevSource.sourceId,
                  sourceLabel: prevSource.sourceLabel,
                  previousValue: prevValue,
                },
              }
            : {}),
        };
        tokenFlatValues[tokenPath] = rawVal;
      }
    }

    const provenance: ProvenanceTag = {
      sourceId: layer.sourceId,
      sourceLabel: layer.sourceLabel,
      sourceKind: layer.sourceKind,
      ...(layer.sourceVersion !== undefined ? { sourceVersion: layer.sourceVersion } : {}),
    };

    for (const asset of snap.assets) {
      assets.push({ ...asset, ...provenance });
      if (!collectionMap.has(asset.collectionId)) {
        collectionMap.set(asset.collectionId, {
          id: asset.collectionId,
          name: asset.collectionId,
        });
      }
    }
    for (const ddr of snap.ddrs) {
      ddrMap.set(`${layer.sourceId}:${ddr.id}`, { ...ddr, ...provenance });
    }
    sources.push({
      id: layer.sourceId,
      label: layer.sourceLabel,
      kind: layer.sourceKind,
      version: layer.sourceVersion,
      rootDir: layer.rootDir,
      assetCount: snap.assets.length,
    });
  }

  const mergedCollections =
    collectionMap.size > 0
      ? Array.from(collectionMap.values()).sort(
          (a, b) => (a.order ?? 999) - (b.order ?? 999) || a.id.localeCompare(b.id),
        )
      : DEFAULT_DESIGN_COLLECTIONS;

  assets.sort(
    (a, b) =>
      a.collectionId.localeCompare(b.collectionId) ||
      a.id.localeCompare(b.id) ||
      a.sourceId.localeCompare(b.sourceId),
  );
  const ddrs = Array.from(ddrMap.values()).sort((a, b) => {
    if (a.sourceKind !== b.sourceKind) return a.sourceKind === "local" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  const primarySource = sources[0];
  const snapshot: DesignSystemSnapshot = {
    manifest: {
      schemaVersion: "1",
      id: primarySource?.id ?? "local",
      name:
        sources.length > 1
          ? sources.map((s) => s.label).join(" + ")
          : (primarySource?.label ?? "Local Design System"),
      description: "Merged effective DesignSystem resolved for workspace.",
      createdAt: new Date(0).toISOString(),
      collections: mergedCollections,
    },
    collections: mergedCollections,
    foundation: mergedFoundation ?? DEFAULT_DESIGN_SYSTEM_FOUNDATION,
    ...(mergedPerceptual ? { perceptual: mergedPerceptual } : {}),
    tokens: mergedTokens as DtcgTokenGroup,
    assets,
    ddrs,
  };

  return {
    workspaceDir,
    hasLocalDesignSystem: localDesignSystems.length > 0,
    localRootDir: localDesignSystems.length > 0 ? path.join(workspaceDir, "design-systems") : null,
    localDesignSystems,
    upstreams,
    missingUpstreams,
    sources,
    collections: mergedCollections,
    snapshot,
    assets,
    tokenSources,
  };
}

/**
 * Read a source or specimen file from a resolved Workspace DesignSystem layer with strict traversal protection.
 */
export async function readResolvedDsSourceFile(
  workspaceDir: string,
  sourceId: string,
  relPath: string,
  homeDir?: string,
): Promise<string> {
  const resolved = await resolveWorkspaceDesignSystem({ workspaceDir, homeDir });
  const targetSource = resolved.sources.find((s) => s.id === sourceId);
  if (!targetSource) {
    throw new Error(`DesignSystem source "${sourceId}" not found in workspace.`);
  }
  const clean = relPath.replace(/^\/+/, "").replace(/\\/g, "/");
  const rootAbs = path.resolve(targetSource.rootDir);
  const abs = path.resolve(rootAbs, clean);
  const rel = path.relative(rootAbs, abs);
  if (!clean || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Invalid DesignSystem source path "${relPath}".`);
  }
  const realRoot = await realpath(rootAbs);
  const realAbs = await realpath(abs);
  const realRel = path.relative(realRoot, realAbs);
  if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) {
    throw new Error(`Invalid DesignSystem source path "${relPath}".`);
  }
  return readFile(realAbs, "utf8");
}

const CODE_EXTS = [".tsx", ".ts", ".jsx", ".js"];

function toPascalCase(segment: string): string {
  return segment
    .split(/[-_]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}

function findEntryCaseInsensitive(dir: string, targetName: string): string | null {
  if (!existsSync(dir)) return null;
  const entries = readdirSync(dir);
  const exact = entries.find((e) => e === targetName);
  if (exact) return exact;
  const lower = targetName.toLowerCase();
  return entries.find((e) => e.toLowerCase() === lower) ?? null;
}

/**
 * Resolve a component specifier (e.g. `button`, `Button`, `radio`, `radio/demos`) inside a `code/react` directory,
 * preserving exact on-disk filename casing even on case-insensitive filesystems (macOS APFS).
 */
export function resolveCodeReactFile(
  codeReactDir: string,
  subpath: string,
): { absPath: string; relFromCodeReact: string } | null {
  if (!existsSync(codeReactDir)) return null;
  const clean = subpath.replace(/^\/+/, "");
  if (!clean) return null;

  const segments = clean.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const first = segments[0];
  if (!first) return null;
  const firstVariants = [toPascalCase(first), first, first.toLowerCase()];

  for (const fv of firstVariants) {
    const matchedFirst = findEntryCaseInsensitive(codeReactDir, fv);
    const tailSegments = segments.slice(1);

    if (tailSegments.length === 0) {
      if (matchedFirst) {
        const matchedPath = path.join(codeReactDir, matchedFirst);
        if (statSync(matchedPath).isFile()) {
          return { absPath: matchedPath, relFromCodeReact: matchedFirst };
        }
        if (statSync(matchedPath).isDirectory()) {
          for (const ext of CODE_EXTS) {
            const idxName = findEntryCaseInsensitive(matchedPath, `index${ext}`);
            if (idxName) {
              const idxAbs = path.join(matchedPath, idxName);
              if (statSync(idxAbs).isFile()) {
                return { absPath: idxAbs, relFromCodeReact: `${matchedFirst}/${idxName}` };
              }
            }
          }
        }
      }
      for (const ext of CODE_EXTS) {
        const matchedFile = findEntryCaseInsensitive(codeReactDir, `${fv}${ext}`);
        if (matchedFile) {
          const abs = path.join(codeReactDir, matchedFile);
          if (statSync(abs).isFile()) {
            return { absPath: abs, relFromCodeReact: matchedFile };
          }
        }
      }
    } else if (matchedFirst) {
      const subDir = path.join(codeReactDir, matchedFirst);
      if (!existsSync(subDir) || !statSync(subDir).isDirectory()) continue;
      const tailRel = tailSegments.join("/");
      const exactTail = path.resolve(subDir, tailRel);
      if (!exactTail.startsWith(path.resolve(subDir))) continue;

      const parentDir = path.dirname(exactTail);
      const baseName = path.basename(exactTail);
      const matchedLeaf = findEntryCaseInsensitive(parentDir, baseName);
      if (matchedLeaf) {
        const leafAbs = path.join(parentDir, matchedLeaf);
        if (statSync(leafAbs).isFile()) {
          return {
            absPath: leafAbs,
            relFromCodeReact: path.relative(codeReactDir, leafAbs).replace(/\\/g, "/"),
          };
        }
      }
      for (const ext of CODE_EXTS) {
        const matchedWithExt = findEntryCaseInsensitive(parentDir, `${baseName}${ext}`);
        if (matchedWithExt) {
          const abs = path.join(parentDir, matchedWithExt);
          if (statSync(abs).isFile()) {
            return {
              absPath: abs,
              relFromCodeReact: path.relative(codeReactDir, abs).replace(/\\/g, "/"),
            };
          }
        }
      }
    }
  }

  return null;
}

// Re-export for convenience where a registry version dir must be read standalone.
export async function readRegistrySnapshot(
  homeDir: string,
  dsId: string,
  version: string,
): Promise<DesignSystemSnapshot | null> {
  if (!DesignSystemIdSchema.safeParse(dsId).success) {
    throw new InvalidDesignSystemIdError(dsId);
  }
  const normalizedVersion = semver.valid(version);
  if (!normalizedVersion) {
    throw new InvalidVersionError(`Invalid SemVer version "${version}".`, { version });
  }
  const dir = path.join(homeDir, "registry", "design-systems", dsId, normalizedVersion);
  if (!existsSync(path.join(dir, "ds.json"))) return null;
  const result = await validateDesignSystemDir(dir);
  if (!result.valid || !result.snapshot) {
    throw new DesignSystemValidationError(dsId, result.issues, dir);
  }
  return result.snapshot;
}
