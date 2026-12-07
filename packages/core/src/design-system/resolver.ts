import { existsSync, readdirSync, statSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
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
  type Pattern,
  PatternsIndexSchema,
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
  principlesMarkdown?: string;
  tokens?: Record<string, unknown>;
  components: ProductComponent[];
  patterns: Pattern[];
  exemplars: Exemplar[];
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
  let principlesMarkdown: string | undefined;
  let tokens: Record<string, unknown> | undefined;
  const components: ProductComponent[] = [];
  let patterns: Pattern[] = [];
  let exemplars: Exemplar[] = [];
  let ddrs: Ddr[] = [];

  const foundationPath = path.join(rootDir, "foundation", "foundation.json");
  if (existsSync(foundationPath)) {
    try {
      foundation = FoundationSchema.parse(await readJsonFile(foundationPath));
      hasAny = true;
    } catch {
      // Ignore malformed optional file
    }
  }

  const principlesPath = path.join(rootDir, "foundation", "principles.md");
  if (existsSync(principlesPath)) {
    principlesMarkdown = await readFile(principlesPath, "utf8").catch(() => undefined);
    if (principlesMarkdown) hasAny = true;
  }

  const tokensPath = path.join(rootDir, "tokens", "tokens.dtcg.json");
  if (existsSync(tokensPath)) {
    try {
      tokens = (await readJsonFile(tokensPath)) as Record<string, unknown>;
      hasAny = true;
    } catch {
      // Ignore
    }
  }

  const componentsDir = path.join(rootDir, "components");
  if (existsSync(componentsDir)) {
    const entries = (await readdir(componentsDir)).filter((f) => f.endsWith(".json")).sort();
    for (const file of entries) {
      try {
        const comp = ProductComponentSchema.parse(
          await readJsonFile(path.join(componentsDir, file)),
        );
        components.push(comp);
        hasAny = true;
      } catch {
        // Ignore invalid component JSON
      }
    }
  }

  const patternsPath = path.join(rootDir, "patterns", "index.json");
  if (existsSync(patternsPath)) {
    try {
      patterns = PatternsIndexSchema.parse(await readJsonFile(patternsPath)).patterns;
      hasAny = true;
    } catch {
      // Ignore
    }
  }

  const exemplarsPath = path.join(rootDir, "exemplars", "index.json");
  if (existsSync(exemplarsPath)) {
    try {
      exemplars = ExemplarsIndexSchema.parse(await readJsonFile(exemplarsPath)).exemplars;
      hasAny = true;
    } catch {
      // Ignore
    }
  }

  const ddrPath = path.join(rootDir, "ddr", "index.json");
  if (existsSync(ddrPath)) {
    try {
      ddrs = DdrIndexSchema.parse(await readJsonFile(ddrPath)).ddrs;
      hasAny = true;
    } catch {
      // Ignore
    }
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
    principlesMarkdown,
    tokens,
    components,
    patterns,
    exemplars,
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

export function getProjectLocalDsDir(projectRootDir: string, id: string, version: string): string {
  return path.join(projectRootDir, ".murasaki", "ds", `${id}@${version}`);
}

async function ensureGitInfoExclude(projectRootDir: string, pattern: string): Promise<void> {
  const gitInfoDir = path.join(projectRootDir, ".git", "info");
  if (!existsSync(gitInfoDir)) return;
  const excludePath = path.join(gitInfoDir, "exclude");
  const current = existsSync(excludePath)
    ? await readFile(excludePath, "utf8").catch(() => "")
    : "";
  const lines = current.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes(pattern)) return;
  const suffix = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
  await writeFile(excludePath, `${current}${suffix}${pattern}\n`, "utf8").catch(() => undefined);
}

/**
 * Install an immutable, project-local copy of a materialized DesignSystem release
 * into `<project>/.murasaki/ds/<id>@<version>/` (analogous to `node_modules`).
 */
export async function installProjectDesignSystemSnapshot(
  projectRootDir: string,
  storeDir: string,
  id: string,
  version: string,
): Promise<string> {
  const targetDir = getProjectLocalDsDir(projectRootDir, id, version);
  const markerPath = path.join(targetDir, ".murasaki-store-ready");
  if (existsSync(markerPath)) {
    await ensureGitInfoExclude(projectRootDir, ".murasaki/ds/");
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
    await ensureGitInfoExclude(projectRootDir, ".murasaki/ds/");
    return targetDir;
  } catch (error) {
    await makeTreeWritableRecursive(tmpDir).catch(() => undefined);
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Remove all project-local snapshots for a given DesignSystem id when unbound.
 */
export async function removeProjectDesignSystemSnapshots(
  projectRootDir: string,
  designSystemId: string,
): Promise<void> {
  const dsRoot = path.join(projectRootDir, ".murasaki", "ds");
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

/**
 * Resolve the effective, layered DesignSystem for a Project workspace by combining:
 * 1. Pinned external DesignSystem releases from project-local `.murasaki/ds/<id>@<version>/` (in order, auto-installed from global store if needed)
 * 2. Optional local workspace `design-system/` layer (highest precedence; can extend or override).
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

  for (const ref of refs) {
    try {
      const wsLocalDir = getProjectLocalDsDir(workspaceDir, ref.id, ref.version);
      const projectSandboxDir = manifestId
        ? dsService.homeStore.getProjectSandboxDir(manifestId)
        : null;
      const sandboxLocalDir = projectSandboxDir
        ? getProjectLocalDsDir(projectSandboxDir, ref.id, ref.version)
        : null;
      const entry = await dsService.homeStore.getDesignSystemEntry(ref.id);

      let resolvedRootDir: string | null = null;
      if (existsSync(path.join(wsLocalDir, ".murasaki-store-ready"))) {
        resolvedRootDir = wsLocalDir;
      } else if (
        sandboxLocalDir &&
        existsSync(path.join(sandboxLocalDir, ".murasaki-store-ready"))
      ) {
        resolvedRootDir = sandboxLocalDir;
      } else if (entry) {
        const storeDir = dsService.homeStore.getDesignSystemStoreDir(ref.id, ref.version);
        const storeMarker = path.join(storeDir, ".murasaki-store-ready");
        if (!existsSync(storeMarker) && !entry.trashedAt) {
          await dsService.ensureMaterializedRelease(ref.id, ref.version);
        }
        if (existsSync(storeMarker)) {
          const installRoot =
            projectSandboxDir && existsSync(projectSandboxDir) ? projectSandboxDir : workspaceDir;
          resolvedRootDir = await installProjectDesignSystemSnapshot(
            installRoot,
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

  // Fallback for legacy projects that still carry a copied src/design-system/snapshot.json without materialized upstreams
  if (layers.length === 0) {
    const legacySnapshotPath = path.join(workspaceDir, "src", "design-system", "snapshot.json");
    if (existsSync(legacySnapshotPath)) {
      try {
        const legacy = await readJsonFile<DesignSystemSnapshot>(legacySnapshotPath);
        layers.push({
          sourceId: legacy.manifest.id,
          sourceLabel: legacy.manifest.currentVersion
            ? `${legacy.manifest.id}@${legacy.manifest.currentVersion}`
            : legacy.manifest.id,
          sourceKind: "upstream",
          sourceVersion: legacy.manifest.currentVersion ?? undefined,
          rootDir: workspaceDir,
          foundation: legacy.foundation,
          principlesMarkdown: legacy.foundation.principlesMarkdown,
          tokens: legacy.tokens,
          components: legacy.components,
          patterns: legacy.patterns,
          exemplars: legacy.exemplars,
          ddrs: legacy.ddrs,
        });
      } catch {
        // Ignore
      }
    }
  }

  let mergedFoundation: Foundation = DEFAULT_EMPTY_FOUNDATION;
  const principlesParts: string[] = [];
  let mergedTokens: Record<string, unknown> = {};
  const tokenSources: Record<string, ResolvedTokenSourceInfo> = {};
  const tokenFlatValues: Record<string, string> = {};

  const components: ResolvedComponentItem[] = [];
  const patterns: ResolvedPatternItem[] = [];
  const exemplars: ResolvedExemplarItem[] = [];
  const ddrMap = new Map<string, ResolvedDdrItem>();
  const sources: DesignSystemSourceMeta[] = [];

  for (const layer of layers) {
    if (layer.foundation) {
      mergedFoundation = layer.foundation;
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
    tokens: mergedTokens as DtcgTokenGroup,
    components,
    patterns,
    exemplars,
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
    ddrs,
    tokenSources,
  };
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
