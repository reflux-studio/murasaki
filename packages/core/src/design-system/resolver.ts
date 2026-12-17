import { existsSync, readdirSync, statSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { readJsonFile } from "../infra/atomic-file.js";
import {
  type Ddr,
  DdrIndexSchema,
  DEFAULT_DESIGN_COLLECTIONS,
  type DesignAsset,
  DesignAssetSchema,
  type DesignCollection,
  DesignSystemManifestSchema,
  type DesignSystemSnapshot,
  type DtcgTokenGroup,
  type Exemplar,
  ExemplarsIndexSchema,
  type Foundation,
  FoundationSchema,
  type MotionAsset,
  MotionsIndexSchema,
  type Pattern,
  PatternsIndexSchema,
  type PerceptualPatterns,
  PerceptualPatternsSchema,
  type ProductComponent,
  ProductComponentSchema,
} from "../schemas/design-system.js";
import {
  type AppConfig,
  type DesignSystemRef,
  getProjectDesignSystemRefs,
  ProjectManifestSchema,
} from "../schemas/project.js";
import { DesignSystemService } from "./service.js";

export interface DesignSystemSourceMeta {
  id: string;
  label: string;
  kind: "local" | "upstream";
  version?: string;
  rootDir: string;
  componentCount: number;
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

export interface ResolvedComponentItem extends ProductComponent, ProvenanceTag {}
export interface ResolvedPatternItem extends Pattern, ProvenanceTag {}
export interface ResolvedExemplarItem extends Exemplar, ProvenanceTag {}
export interface ResolvedMotionItem extends MotionAsset, ProvenanceTag {}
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

export type UpstreamDesignSystemStatus = "active" | "trashed" | "detached";

export interface ResolvedWorkspaceDesignSystem {
  workspaceDir: string;
  hasLocalDesignSystem: boolean;
  localRootDir: string | null;
  localDesignSystems: LocalDesignSystemMeta[];
  upstreams: Array<{
    id: string;
    version: string;
    tag: string;
    rootDir: string;
    status: UpstreamDesignSystemStatus;
  }>;
  detachedUpstreams: DesignSystemRef[];
  trashedUpstreams: DesignSystemRef[];
  missingUpstreams: DesignSystemRef[];
  sources: DesignSystemSourceMeta[];
  collections: DesignCollection[];
  snapshot: DesignSystemSnapshot;
  components: ResolvedComponentItem[];
  patterns: ResolvedPatternItem[];
  exemplars: ResolvedExemplarItem[];
  motions: ResolvedMotionItem[];
  assets: ResolvedDesignAssetItem[];
  ddrs: ResolvedDdrItem[];
  tokenSources: Record<string, ResolvedTokenSourceInfo>;
}

const DEFAULT_EMPTY_FOUNDATION: Foundation = {
  principles: ["Keep interfaces clear, consistent, and token-driven."],
  productGoals: ["Deliver reliable workflows using registered design tokens and components."],
  toneOfVoice: "Direct, concise, and professional.",
  layoutFramework: {
    shell: "sidebar-plus-topbar",
    gridColumns: 12,
    density: "comfortable",
    headerPattern: "sticky-page-header",
  },
};

const BUILTIN_COLLECTION_IDS = new Set(["components", "patterns", "exemplars", "motions"]);

interface PartialLayerData {
  sourceId: string;
  sourceLabel: string;
  sourceKind: "local" | "upstream";
  sourceVersion?: string;
  rootDir: string;
  collections: DesignCollection[];
  foundation?: Foundation;
  perceptual?: PerceptualPatterns;
  principlesMarkdown?: string;
  tokens?: Record<string, unknown>;
  components: ProductComponent[];
  patterns: Pattern[];
  exemplars: Exemplar[];
  motions: MotionAsset[];
  assets: DesignAsset[];
  ddrs: Ddr[];
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function flattenTokenValues(
  node: Record<string, unknown>,
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> {
  for (const [key, val] of Object.entries(node)) {
    if (key.startsWith("$") || !isPlainRecord(val)) continue;
    const next = prefix ? `${prefix}.${key}` : key;
    if ("$value" in val) {
      out[next] = typeof val.$value === "string" ? val.$value : JSON.stringify(val.$value);
    } else {
      flattenTokenValues(val, next, out);
    }
  }
  return out;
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

async function readDynamicCollectionsFromDir(
  rootDir: string,
  declaredCollections: DesignCollection[],
): Promise<DesignAsset[]> {
  const results: DesignAsset[] = [];
  const collectionsRoot = path.join(rootDir, "collections");
  if (!existsSync(collectionsRoot)) return results;

  const colIds = new Set<string>(declaredCollections.map((c) => c.id));
  const diskDirs = await readdir(collectionsRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of diskDirs) {
    if (entry.isDirectory()) colIds.add(entry.name);
  }

  for (const colId of Array.from(colIds).sort()) {
    if (BUILTIN_COLLECTION_IDS.has(colId)) continue;
    const colDir = path.join(collectionsRoot, colId);
    if (!existsSync(colDir)) continue;
    const entries = await readdir(colDir, { withFileTypes: true }).catch(() => []);
    const jsonFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => e.name)
      .sort();
    for (const file of jsonFiles) {
      const raw = await readJsonFile(path.join(colDir, file)).catch(() => null);
      if (!raw) continue;
      if (file === "index.json" && isPlainRecord(raw) && Array.isArray(raw.assets)) {
        for (const item of raw.assets) {
          const parsed = DesignAssetSchema.safeParse(
            isPlainRecord(item) ? { collectionId: colId, ...item } : item,
          );
          if (parsed.success) results.push(parsed.data);
        }
      } else if (Array.isArray(raw)) {
        for (const item of raw) {
          const parsed = DesignAssetSchema.safeParse(
            isPlainRecord(item) ? { collectionId: colId, ...item } : item,
          );
          if (parsed.success) results.push(parsed.data);
        }
      } else if (isPlainRecord(raw)) {
        const parsed = DesignAssetSchema.safeParse({ collectionId: colId, ...raw });
        if (parsed.success) results.push(parsed.data);
      }
    }
    const subDirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
    for (const sub of subDirs) {
      const specPath = path.join(colDir, sub, "spec.json");
      if (!existsSync(specPath)) continue;
      const raw = await readJsonFile(specPath).catch(() => null);
      if (!raw || !isPlainRecord(raw)) continue;
      const parsed = DesignAssetSchema.safeParse({ id: sub, collectionId: colId, ...raw });
      if (parsed.success) results.push(parsed.data);
    }
  }

  return results;
}

async function readDesignSystemLayerDir(
  rootDir: string,
  meta: {
    sourceId: string;
    sourceLabel: string;
    sourceKind: "local" | "upstream";
    sourceVersion?: string;
  },
): Promise<PartialLayerData | null> {
  if (!existsSync(rootDir)) return null;

  let hasAny = false;
  let resolvedLabel = meta.sourceLabel;
  let declaredCollections: DesignCollection[] = DEFAULT_DESIGN_COLLECTIONS;

  const manifestPath = path.join(rootDir, "ds.json");
  if (existsSync(manifestPath)) {
    const rawManifest = await readJsonFile(manifestPath).catch(() => null);
    const parsedManifest = DesignSystemManifestSchema.safeParse(rawManifest);
    if (parsedManifest.success) {
      resolvedLabel = parsedManifest.data.name || resolvedLabel;
      if (parsedManifest.data.collections && parsedManifest.data.collections.length > 0) {
        declaredCollections = parsedManifest.data.collections;
      }
      hasAny = true;
    } else if (
      isPlainRecord(rawManifest) &&
      typeof rawManifest.name === "string" &&
      rawManifest.name.trim()
    ) {
      resolvedLabel = rawManifest.name.trim();
      hasAny = true;
    }
  }

  let foundation: Foundation | undefined;
  let perceptual: PerceptualPatterns | undefined;
  let principlesMarkdown: string | undefined;
  let tokens: Record<string, unknown> | undefined;
  const components: ProductComponent[] = [];
  let patterns: Pattern[] = [];
  let exemplars: Exemplar[] = [];
  let motions: MotionAsset[] = [];
  let ddrs: Ddr[] = [];

  const foundationPath = path.join(rootDir, "foundation", "foundation.json");
  if (existsSync(foundationPath)) {
    foundation = FoundationSchema.parse(await readJsonFile(foundationPath));
    hasAny = true;
  }

  const perceptualPath = path.join(rootDir, "foundation", "perceptual.json");
  if (existsSync(perceptualPath)) {
    perceptual = PerceptualPatternsSchema.parse(await readJsonFile(perceptualPath));
    hasAny = true;
  }

  const principlesPath = path.join(rootDir, "foundation", "principles.md");
  if (existsSync(principlesPath)) {
    principlesMarkdown = await readFile(principlesPath, "utf8");
    if (principlesMarkdown) hasAny = true;
  }

  const tokensPath = existsSync(path.join(rootDir, "tokens", "tokens.dtcg.json"))
    ? path.join(rootDir, "tokens", "tokens.dtcg.json")
    : path.join(rootDir, "tokens.json");
  if (existsSync(tokensPath)) {
    tokens = (await readJsonFile(tokensPath)) as Record<string, unknown>;
    hasAny = true;
  }

  const componentsDir = path.join(rootDir, "components");
  if (existsSync(componentsDir)) {
    const entries = (await readdir(componentsDir)).filter((f) => f.endsWith(".json")).sort();
    for (const file of entries) {
      const comp = ProductComponentSchema.parse(await readJsonFile(path.join(componentsDir, file)));
      components.push(comp);
      hasAny = true;
    }
  }

  const patternsPath = path.join(rootDir, "patterns", "index.json");
  if (existsSync(patternsPath)) {
    patterns = PatternsIndexSchema.parse(await readJsonFile(patternsPath)).patterns;
    hasAny = true;
  }

  const exemplarsPath = path.join(rootDir, "exemplars", "index.json");
  if (existsSync(exemplarsPath)) {
    exemplars = ExemplarsIndexSchema.parse(await readJsonFile(exemplarsPath)).exemplars;
    hasAny = true;
  }

  const motionsPath = path.join(rootDir, "motions", "index.json");
  if (existsSync(motionsPath)) {
    motions = MotionsIndexSchema.parse(await readJsonFile(motionsPath)).motions;
    hasAny = true;
  }

  const ddrPath = path.join(rootDir, "ddr", "index.json");
  if (existsSync(ddrPath)) {
    ddrs = DdrIndexSchema.parse(await readJsonFile(ddrPath)).ddrs;
    hasAny = true;
  }

  const customAssets = await readDynamicCollectionsFromDir(rootDir, declaredCollections);
  if (customAssets.length > 0) {
    hasAny = true;
  }

  const assets: DesignAsset[] = [
    ...components.map((c) => ({
      id: c.id,
      collectionId: "components",
      name: c.name,
      category: c.category,
      description: c.description,
      specimen: c.specimen,
      sourceFile: c.sourceFile,
      usage: c.usage,
      related: c.related,
    })),
    ...patterns.map((p) => ({
      id: p.id,
      collectionId: "patterns",
      name: p.name,
      category: p.category,
      description: p.description,
      specimen: p.specimen,
      usage: p.usage,
      related: p.related,
    })),
    ...exemplars.map((e) => ({
      id: e.id,
      collectionId: "exemplars",
      name: e.name,
      category: e.category,
      description: e.description,
      specimen: e.specimen,
      usage: e.usage,
      related: e.related,
    })),
    ...motions.map((m) => ({
      id: m.id,
      collectionId: "motions",
      name: m.name,
      category: m.category,
      description: m.description,
      specimen: m.specimen,
      usage: m.usage,
      related: m.related,
    })),
    ...customAssets,
  ];

  if (!hasAny && !existsSync(path.join(rootDir, "code", "react"))) {
    return null;
  }

  return {
    sourceId: meta.sourceId,
    sourceLabel: resolvedLabel,
    sourceKind: meta.sourceKind,
    ...(meta.sourceVersion !== undefined ? { sourceVersion: meta.sourceVersion } : {}),
    rootDir,
    collections: declaredCollections,
    foundation,
    perceptual,
    principlesMarkdown,
    tokens,
    components,
    patterns,
    exemplars,
    motions,
    assets,
    ddrs,
  };
}

async function readLocalDesignSystemLayers(workspaceDir: string): Promise<{
  layers: PartialLayerData[];
  metas: LocalDesignSystemMeta[];
}> {
  const localRoot = path.join(workspaceDir, "design-systems");
  if (!existsSync(localRoot)) {
    return { layers: [], metas: [] };
  }
  const entries = await readdir(localRoot, { withFileTypes: true }).catch(() => []);
  const dirNames = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();

  const layers: PartialLayerData[] = [];
  const metas: LocalDesignSystemMeta[] = [];

  for (const dsId of dirNames) {
    const dir = path.join(localRoot, dsId);
    const layer = await readDesignSystemLayerDir(dir, {
      sourceId: dsId,
      sourceLabel: dsId,
      sourceKind: "local",
    });
    if (layer) {
      layers.push(layer);
      metas.push({ id: dsId, name: layer.sourceLabel, rootDir: dir });
    }
  }

  return { layers, metas };
}

async function readUpstreamLayerFromStoreDir(
  storeDir: string,
  ref: DesignSystemRef,
): Promise<PartialLayerData | null> {
  return readDesignSystemLayerDir(storeDir, {
    sourceId: ref.id,
    sourceLabel: ref.id,
    sourceKind: "upstream",
    sourceVersion: ref.version,
  });
}

export async function makeTreeWritableRecursive(dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  await chmod(dir, 0o755).catch(() => undefined);
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await makeTreeWritableRecursive(full);
    } else if (entry.isFile()) {
      await chmod(full, 0o644).catch(() => undefined);
    }
  }
}

export function getProjectLocalDsDir(
  projectDsRootDir: string,
  id: string,
  version: string,
): string {
  return path.join(projectDsRootDir, `${id}@${version}`);
}

/**
 * Install an immutable copy of a materialized DesignSystem release into the workspace runtime DS cache
 * (`~/.murasaki/runtime/workspace-ds/<workspaceId>/<id>@<version>/`, outside workspace Git working trees).
 */
export async function installProjectDesignSystemSnapshot(
  projectDsRootDir: string,
  storeDir: string,
  id: string,
  version: string,
): Promise<string> {
  const targetDir = getProjectLocalDsDir(projectDsRootDir, id, version);
  const markerPath = path.join(targetDir, ".murasaki-store-ready");
  if (existsSync(markerPath)) {
    return targetDir;
  }

  const tmpDir = `${targetDir}.tmp-${process.pid}-${Date.now()}`;
  await mkdir(path.dirname(targetDir), { recursive: true });
  await rm(tmpDir, { recursive: true, force: true });

  try {
    await cp(storeDir, tmpDir, { recursive: true });
    if (existsSync(targetDir)) {
      await makeTreeWritableRecursive(targetDir).catch(() => undefined);
      await rm(targetDir, { recursive: true, force: true });
    }
    await rename(tmpDir, targetDir);
    return targetDir;
  } catch (error) {
    await makeTreeWritableRecursive(tmpDir).catch(() => undefined);
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Remove all workspace-local snapshots for a given DesignSystem id when unbound.
 */
export async function removeProjectDesignSystemSnapshots(
  projectDsRootDir: string,
  designSystemId: string,
): Promise<void> {
  if (!existsSync(projectDsRootDir)) return;
  const entries = await readdir(projectDsRootDir, { withFileTypes: true });
  for (const item of entries) {
    if (item.name.startsWith(`${designSystemId}@`)) {
      const fullPath = path.join(projectDsRootDir, item.name);
      await makeTreeWritableRecursive(fullPath).catch(() => undefined);
      await rm(fullPath, { recursive: true, force: true });
    }
  }
}

function resolveProjectDsRootForDir(
  workspaceDir: string,
  manifestId: string | null,
  dsService: DesignSystemService,
): string {
  const id = manifestId ?? path.basename(workspaceDir);
  return dsService.homeStore.getProjectDesignSystemsDir(id);
}

/**
 * Resolve the effective, layered DesignSystem for a Workspace working tree.
 * - When `appId` is provided: STRICT explicit binding — only merges DS layers explicitly listed
 *   in `workspace.json#apps[appId].designSystems[]` (empty array = zero DS applied, no implicit inheritance).
 * - When `appId` is omitted: merges all project-available external DSes and local `design-systems/<dsId>/`
 *   layers for workspace-level inspection & asset browsing.
 */
export async function resolveWorkspaceDesignSystem(options: {
  workspaceDir: string;
  appId?: string;
  homeDir?: string;
  designSystemService?: DesignSystemService;
}): Promise<ResolvedWorkspaceDesignSystem> {
  const workspaceDir = path.resolve(options.workspaceDir);
  const dsService =
    options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });

  let manifestId: string | null = null;
  let refs: DesignSystemRef[] = [];
  let apps: AppConfig[] = [];
  const manifestPath = path.join(workspaceDir, "workspace.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = ProjectManifestSchema.parse(await readJsonFile(manifestPath));
      manifestId = manifest.id;
      refs = getProjectDesignSystemRefs(manifest);
      apps = manifest.apps ?? [];
    } catch {
      refs = [];
      apps = [];
    }
  }

  const allAvailableLayers: PartialLayerData[] = [];
  const upstreams: ResolvedWorkspaceDesignSystem["upstreams"] = [];
  const detachedUpstreams: DesignSystemRef[] = [];
  const trashedUpstreams: DesignSystemRef[] = [];
  const missingUpstreams: DesignSystemRef[] = [];

  const projectWorkspaceRoot = resolveProjectDsRootForDir(workspaceDir, manifestId, dsService);

  for (const ref of refs) {
    try {
      const wsLocalDir = getProjectLocalDsDir(projectWorkspaceRoot, ref.id, ref.version);
      const entry = await dsService.homeStore.getDesignSystemEntry(ref.id);

      let resolvedRootDir: string | null = null;
      if (existsSync(path.join(wsLocalDir, ".murasaki-store-ready"))) {
        resolvedRootDir = wsLocalDir;
      } else if (entry) {
        const storeDir = dsService.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
        const storeMarker = path.join(storeDir, ".murasaki-store-ready");
        if (!existsSync(storeMarker) && !entry.trashedAt) {
          await dsService.ensureMaterializedRelease(ref.id, ref.version);
        }
        if (existsSync(storeMarker)) {
          resolvedRootDir = await installProjectDesignSystemSnapshot(
            projectWorkspaceRoot,
            storeDir,
            ref.id,
            ref.version,
          );
        }
      }

      if (!resolvedRootDir) {
        missingUpstreams.push(ref);
        continue;
      }

      const layer = await readUpstreamLayerFromStoreDir(resolvedRootDir, ref);
      if (!layer) {
        missingUpstreams.push(ref);
        continue;
      }

      const status: UpstreamDesignSystemStatus = !entry
        ? "detached"
        : entry.trashedAt
          ? "trashed"
          : "active";
      if (status === "trashed") {
        trashedUpstreams.push(ref);
      } else if (status === "detached") {
        detachedUpstreams.push(ref);
      }
      upstreams.push({
        id: ref.id,
        version: ref.version,
        tag: ref.tag,
        rootDir: resolvedRootDir,
        status,
      });
      allAvailableLayers.push(layer);
    } catch {
      missingUpstreams.push(ref);
    }
  }

  const { layers: localLayers, metas: localDesignSystems } =
    await readLocalDesignSystemLayers(workspaceDir);
  allAvailableLayers.push(...localLayers);

  // Strict explicit binding when appId is specified: zero implicit inheritance.
  let layers: PartialLayerData[];
  if (options.appId) {
    const app = apps.find((a) => a.id === options.appId);
    const explicitIds = app?.designSystems ?? [];
    const byId = new Map<string, PartialLayerData>();
    for (const layer of allAvailableLayers) {
      byId.set(layer.sourceId, layer);
    }
    layers = explicitIds
      .map((id) => byId.get(id))
      .filter((layer): layer is PartialLayerData => Boolean(layer));
  } else {
    layers = allAvailableLayers;
  }

  let mergedFoundation: Foundation = DEFAULT_EMPTY_FOUNDATION;
  let mergedPerceptual: PerceptualPatterns | undefined;
  const principlesParts: string[] = [];
  let mergedTokens: Record<string, unknown> = {};
  const tokenSources: Record<string, ResolvedTokenSourceInfo> = {};
  const tokenFlatValues: Record<string, string> = {};

  const collectionMap = new Map<string, DesignCollection>();
  const components: ResolvedComponentItem[] = [];
  const patterns: ResolvedPatternItem[] = [];
  const exemplars: ResolvedExemplarItem[] = [];
  const motions: ResolvedMotionItem[] = [];
  const assets: ResolvedDesignAssetItem[] = [];
  const ddrMap = new Map<string, ResolvedDdrItem>();
  const sources: DesignSystemSourceMeta[] = [];

  for (const layer of layers) {
    for (const col of layer.collections) {
      if (!collectionMap.has(col.id)) {
        collectionMap.set(col.id, col);
      }
    }
    if (layer.foundation) {
      mergedFoundation = layer.foundation;
    }
    if (layer.perceptual) {
      mergedPerceptual = layer.perceptual;
    }
    if (layer.principlesMarkdown?.trim()) {
      principlesParts.push(layer.principlesMarkdown.trim());
    }
    if (layer.tokens) {
      mergedTokens = deepMergeTokens(mergedTokens, layer.tokens);
      const flat = flattenTokenValues(layer.tokens);
      for (const [tokenPath, rawVal] of Object.entries(flat)) {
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
      sourceVersion: layer.sourceVersion,
    };

    for (const comp of layer.components) {
      components.push({ ...comp, ...provenance });
    }
    for (const pat of layer.patterns) {
      patterns.push({ ...pat, ...provenance });
    }
    for (const ex of layer.exemplars) {
      exemplars.push({ ...ex, ...provenance });
    }
    for (const mot of layer.motions) {
      motions.push({ ...mot, ...provenance });
    }
    for (const asset of layer.assets) {
      assets.push({ ...asset, ...provenance });
      if (!collectionMap.has(asset.collectionId)) {
        collectionMap.set(asset.collectionId, {
          id: asset.collectionId,
          name: asset.collectionId,
        });
      }
    }

    for (const ddr of layer.ddrs) {
      const key = `${layer.sourceId}:${ddr.id}`;
      ddrMap.set(key, { ...ddr, ...provenance });
    }

    sources.push({
      id: layer.sourceId,
      label: layer.sourceLabel,
      kind: layer.sourceKind,
      version: layer.sourceVersion,
      rootDir: layer.rootDir,
      componentCount: layer.components.length,
    });
  }

  const mergedCollections =
    collectionMap.size > 0
      ? Array.from(collectionMap.values()).sort(
          (a, b) => (a.order ?? 999) - (b.order ?? 999) || a.id.localeCompare(b.id),
        )
      : DEFAULT_DESIGN_COLLECTIONS;

  components.sort((a, b) => {
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    if (a.sourceKind !== b.sourceKind) return a.sourceKind === "local" ? -1 : 1;
    return a.sourceId.localeCompare(b.sourceId);
  });
  patterns.sort((a, b) => a.id.localeCompare(b.id) || a.sourceId.localeCompare(b.sourceId));
  exemplars.sort((a, b) => a.id.localeCompare(b.id) || a.sourceId.localeCompare(b.sourceId));
  motions.sort((a, b) => a.id.localeCompare(b.id) || a.sourceId.localeCompare(b.sourceId));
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
      currentVersion: primarySource?.version ?? null,
      releases: [],
      collections: mergedCollections,
    },
    collections: mergedCollections,
    foundation: {
      ...mergedFoundation,
      principlesMarkdown: principlesParts.join("\n\n---\n\n"),
    },
    ...(mergedPerceptual ? { perceptual: mergedPerceptual } : {}),
    tokens: mergedTokens as DtcgTokenGroup,
    components,
    patterns,
    exemplars,
    motions,
    assets,
    ddrs,
  };

  const localRootDir =
    localDesignSystems.length > 0 ? path.join(workspaceDir, "design-systems") : null;

  return {
    workspaceDir,
    hasLocalDesignSystem: localDesignSystems.length > 0,
    localRootDir,
    localDesignSystems,
    upstreams,
    detachedUpstreams,
    trashedUpstreams,
    missingUpstreams,
    sources,
    collections: mergedCollections,
    snapshot,
    components,
    patterns,
    exemplars,
    motions,
    assets,
    ddrs,
    tokenSources,
  };
}

/**
 * Read a source or specimen file from a resolved Project DesignSystem layer
 * (`<localDsId>` or an upstream `<dsId>`) with strict path-traversal protection.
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
  return readFile(abs, "utf8");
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
