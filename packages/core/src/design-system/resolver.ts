import { existsSync, readdirSync, statSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { readJsonFile } from "../infra/atomic-file.js";
import {
  type Ddr,
  DdrIndexSchema,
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
  snapshot: DesignSystemSnapshot;
  components: ResolvedComponentItem[];
  patterns: ResolvedPatternItem[];
  exemplars: ResolvedExemplarItem[];
  motions: ResolvedMotionItem[];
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

interface PartialLayerData {
  sourceId: string;
  sourceLabel: string;
  sourceKind: "local" | "upstream";
  sourceVersion?: string;
  rootDir: string;
  foundation?: Foundation;
  perceptual?: PerceptualPatterns;
  principlesMarkdown?: string;
  tokens?: Record<string, unknown>;
  components: ProductComponent[];
  patterns: Pattern[];
  exemplars: Exemplar[];
  motions: MotionAsset[];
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

  const tokensPath = path.join(rootDir, "tokens", "tokens.dtcg.json");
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

  if (!hasAny && !existsSync(path.join(rootDir, "code", "react"))) {
    return null;
  }

  return {
    sourceId: meta.sourceId,
    sourceLabel: meta.sourceLabel,
    sourceKind: meta.sourceKind,
    ...(meta.sourceVersion !== undefined ? { sourceVersion: meta.sourceVersion } : {}),
    rootDir,
    foundation,
    perceptual,
    principlesMarkdown,
    tokens,
    components,
    patterns,
    exemplars,
    motions,
    ddrs,
  };
}

async function readLocalLayerIfPresent(localRootDir: string): Promise<PartialLayerData | null> {
  return readDesignSystemLayerDir(localRootDir, {
    sourceId: "local",
    sourceLabel: "local",
    sourceKind: "local",
  });
}

async function readUpstreamLayerFromStoreDir(
  storeDir: string,
  ref: DesignSystemRef,
): Promise<PartialLayerData | null> {
  return readDesignSystemLayerDir(storeDir, {
    sourceId: ref.id,
    sourceLabel: `${ref.id}@${ref.version}`,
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
  projectWorkspaceDir: string,
  id: string,
  version: string,
): string {
  return path.join(projectWorkspaceDir, "design-systems", `${id}@${version}`);
}

/**
 * Install an immutable, project-workspace-local copy of a materialized DesignSystem release
 * into `<projectWorkspace>/design-systems/<id>@<version>/` (outside Git working trees).
 */
export async function installProjectDesignSystemSnapshot(
  projectWorkspaceDir: string,
  storeDir: string,
  id: string,
  version: string,
): Promise<string> {
  const targetDir = getProjectLocalDsDir(projectWorkspaceDir, id, version);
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
  projectWorkspaceDir: string,
  designSystemId: string,
): Promise<void> {
  const dsRoot = path.join(projectWorkspaceDir, "design-systems");
  if (!existsSync(dsRoot)) return;
  const entries = await readdir(dsRoot, { withFileTypes: true });
  for (const item of entries) {
    if (item.name.startsWith(`${designSystemId}@`)) {
      const fullPath = path.join(dsRoot, item.name);
      await makeTreeWritableRecursive(fullPath).catch(() => undefined);
      await rm(fullPath, { recursive: true, force: true });
    }
  }
}

function resolveProjectWorkspaceRootForDir(
  workspaceDir: string,
  manifestId: string | null,
  dsService: DesignSystemService,
): string {
  if (manifestId) {
    const candidate = dsService.homeStore.getProjectWorkspaceDir(manifestId);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  const baseName = path.basename(workspaceDir);
  if (baseName === "main") {
    return path.resolve(workspaceDir, "..");
  }
  if (path.basename(path.dirname(workspaceDir)) === "drafts") {
    return path.resolve(workspaceDir, "../..");
  }
  return workspaceDir;
}

/**
 * Resolve the effective, layered DesignSystem for a Project working tree (`main/` or `drafts/<id>/`)
 * by combining:
 * 1. Pinned external DesignSystem releases from `<projectWorkspace>/design-systems/<id>@<version>/`
 * 2. Optional local working-tree `design-system/` layer (highest precedence; can extend or override).
 */
export async function resolveWorkspaceDesignSystem(options: {
  workspaceDir: string;
  homeDir?: string;
  designSystemService?: DesignSystemService;
}): Promise<ResolvedWorkspaceDesignSystem> {
  const workspaceDir = path.resolve(options.workspaceDir);
  const dsService =
    options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });

  let manifestId: string | null = null;
  let refs: DesignSystemRef[] = [];
  const manifestPath = path.join(workspaceDir, "murasaki.project.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = ProjectManifestSchema.parse(await readJsonFile(manifestPath));
      manifestId = manifest.id;
      refs = getProjectDesignSystemRefs(manifest);
    } catch {
      refs = [];
    }
  }

  const layers: PartialLayerData[] = [];
  const upstreams: ResolvedWorkspaceDesignSystem["upstreams"] = [];
  const detachedUpstreams: DesignSystemRef[] = [];
  const trashedUpstreams: DesignSystemRef[] = [];
  const missingUpstreams: DesignSystemRef[] = [];

  const projectWorkspaceRoot = resolveProjectWorkspaceRootForDir(
    workspaceDir,
    manifestId,
    dsService,
  );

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
      layers.push(layer);
    } catch {
      missingUpstreams.push(ref);
    }
  }

  const localRootDir = path.join(workspaceDir, "design-system");
  const localLayer = await readLocalLayerIfPresent(localRootDir);
  if (localLayer) {
    layers.push(localLayer);
  }

  let mergedFoundation: Foundation = DEFAULT_EMPTY_FOUNDATION;
  let mergedPerceptual: PerceptualPatterns | undefined;
  const principlesParts: string[] = [];
  let mergedTokens: Record<string, unknown> = {};
  const tokenSources: Record<string, ResolvedTokenSourceInfo> = {};
  const tokenFlatValues: Record<string, string> = {};

  const components: ResolvedComponentItem[] = [];
  const patterns: ResolvedPatternItem[] = [];
  const exemplars: ResolvedExemplarItem[] = [];
  const motions: ResolvedMotionItem[] = [];
  const ddrMap = new Map<string, ResolvedDdrItem>();
  const sources: DesignSystemSourceMeta[] = [];

  for (const layer of layers) {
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

    for (const comp of layer.components) {
      components.push({
        ...comp,
        sourceId: layer.sourceId,
        sourceLabel: layer.sourceLabel,
        sourceKind: layer.sourceKind,
        sourceVersion: layer.sourceVersion,
      });
    }

    for (const pat of layer.patterns) {
      patterns.push({
        ...pat,
        sourceId: layer.sourceId,
        sourceLabel: layer.sourceLabel,
        sourceKind: layer.sourceKind,
        sourceVersion: layer.sourceVersion,
      });
    }

    for (const ex of layer.exemplars) {
      exemplars.push({
        ...ex,
        sourceId: layer.sourceId,
        sourceLabel: layer.sourceLabel,
        sourceKind: layer.sourceKind,
        sourceVersion: layer.sourceVersion,
      });
    }

    for (const mot of layer.motions) {
      motions.push({
        ...mot,
        sourceId: layer.sourceId,
        sourceLabel: layer.sourceLabel,
        sourceKind: layer.sourceKind,
        sourceVersion: layer.sourceVersion,
      });
    }

    for (const ddr of layer.ddrs) {
      const key = `${layer.sourceId}:${ddr.id}`;
      ddrMap.set(key, {
        ...ddr,
        sourceId: layer.sourceId,
        sourceLabel: layer.sourceLabel,
        sourceKind: layer.sourceKind,
        sourceVersion: layer.sourceVersion,
      });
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

  components.sort((a, b) => {
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    if (a.sourceKind !== b.sourceKind) return a.sourceKind === "local" ? -1 : 1;
    return a.sourceId.localeCompare(b.sourceId);
  });
  patterns.sort((a, b) => {
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    return a.sourceId.localeCompare(b.sourceId);
  });
  exemplars.sort((a, b) => {
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    return a.sourceId.localeCompare(b.sourceId);
  });
  motions.sort((a, b) => {
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    return a.sourceId.localeCompare(b.sourceId);
  });
  // Local DDRs first, then upstream DDRs
  const ddrs = Array.from(ddrMap.values()).sort((a, b) => {
    if (a.sourceKind !== b.sourceKind) return a.sourceKind === "local" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  const primaryUpstream = upstreams[0];
  const snapshot: DesignSystemSnapshot = {
    manifest: {
      schemaVersion: "1",
      id: primaryUpstream?.id ?? "local",
      name:
        upstreams.length > 1
          ? upstreams.map((u) => u.id).join(" + ")
          : (primaryUpstream?.id ?? "Local Design System"),
      description: "Merged effective DesignSystem resolved for workspace.",
      createdAt: new Date(0).toISOString(),
      currentVersion: primaryUpstream?.version ?? null,
      releases: [],
    },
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
    ddrs,
  };

  return {
    workspaceDir,
    hasLocalDesignSystem: Boolean(localLayer),
    localRootDir: localLayer ? localRootDir : null,
    upstreams,
    detachedUpstreams,
    trashedUpstreams,
    missingUpstreams,
    sources,
    snapshot,
    components,
    patterns,
    exemplars,
    motions,
    ddrs,
    tokenSources,
  };
}

/**
 * Read a source or specimen file from a resolved Project DesignSystem layer
 * (`local` or an upstream `<dsId>`) with strict path-traversal protection.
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
