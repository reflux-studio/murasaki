import { existsSync, statSync } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import semver from "semver";
import { makeTreeWritableRecursive } from "../design-system/resolver.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { isEnoentError } from "../infra/fs-errors.js";
import { MurasakiStateDb } from "../infra/state-db.js";
import { CanvasDocumentSchema } from "../schemas/canvas.js";
import {
  DesignSystemIdSchema,
  type DesignSystemManifest,
  DesignSystemManifestSchema,
} from "../schemas/design-system.js";
import {
  PresentationFlowsDocumentSchema,
  type WorkspaceManifest,
  WorkspaceManifestSchema,
} from "../schemas/workspace.js";
import {
  createBlankCanvasJson,
  createInitialFlowsJson,
  createTsConfig,
  createWorkspaceGitignore,
  createWorkspacePackageJson,
} from "./templates.js";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "Murasaki",
  GIT_AUTHOR_EMAIL: "studio@murasaki.local",
  GIT_COMMITTER_NAME: "Murasaki",
  GIT_COMMITTER_EMAIL: "studio@murasaki.local",
};

const ASSET_JSON_DIRS = ["components", "patterns", "exemplars", "motions", "collections"] as const;
const IMPORT_RESOLVE_EXTENSIONS = [
  ".tsx",
  ".ts",
  ".jsx",
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".scss",
  ".json",
] as const;
const INDEX_RESOLVE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"] as const;
const RELATIVE_FROM_IMPORT_RE =
  /(\b(?:import|export)\s+(?:type\s+)?[^"'`;]*?\bfrom\s*)(["'])(\.{1,2}\/[^"']+)\2/g;
const RELATIVE_SIDE_EFFECT_IMPORT_RE = /(\bimport\s*)(["'])(\.{1,2}\/[^"']+)\2/g;
const RELATIVE_DYNAMIC_IMPORT_RE = /(\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g;

const LEGACY_WORKSPACE_FILE_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ["murasaki.project.json", "workspace.json"],
  ["murasaki.canvas.json", "canvas.json"],
  ["murasaki.flows.json", "flows.json"],
];

type JsonObject = Record<string, unknown>;

export interface MurasakiHomeMigrationResult {
  homeDir: string;
  migratedStoreSnapshots: string[];
  migratedDesignSystems: string[];
  migratedTrashedWorkspaces: string[];
  renamedGitStores: string[];
  normalizedWorkspaces: string[];
  normalizedDesignSystems: string[];
  stateDbMigrated: boolean;
  removedLegacyPaths: string[];
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function entryExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (isEnoentError(error)) return false;
    throw error;
  }
}

async function readJsonObject(filePath: string, label: string): Promise<JsonObject> {
  const parsed = await readJsonFile(filePath);
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label} at "${filePath}": expected a JSON object.`);
  }
  return parsed;
}

async function writeJsonIfChanged(filePath: string, data: unknown): Promise<boolean> {
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  if (existsSync(filePath)) {
    const current = await readFile(filePath, "utf8");
    if (current === serialized) return false;
  }
  await writeFileAtomic(filePath, serialized);
  return true;
}

async function writeTextIfChanged(filePath: string, content: string): Promise<boolean> {
  if (existsSync(filePath)) {
    const current = await readFile(filePath, "utf8");
    if (current === content) return false;
  }
  await writeFileAtomic(filePath, content);
  return true;
}

async function makeTreeReadOnlyRecursive(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await makeTreeReadOnlyRecursive(full);
    } else if (entry.isFile()) {
      await chmod(full, 0o444);
    }
  }
}

async function pathMtimeIso(target: string): Promise<string> {
  try {
    const info = await stat(target);
    return new Date(info.mtimeMs).toISOString();
  } catch (error) {
    if (isEnoentError(error)) return new Date(0).toISOString();
    throw error;
  }
}

async function readTrashedAt(workspaceDir: string): Promise<string | undefined> {
  const metaPath = path.join(workspaceDir, ".trashed.json");
  if (!existsSync(metaPath)) return undefined;
  const raw = await readJsonObject(metaPath, ".trashed.json");
  return typeof raw.trashedAt === "string" && raw.trashedAt.length > 0 ? raw.trashedAt : undefined;
}

/**
 * Resolve a legacy asset reference against `dsDir`, repairing the old `design-system/` prefix and
 * rejecting paths that escape the DesignSystem directory or point at a missing file.
 */
function resolveDsRelativeFile(raw: string, dsDir: string): string | undefined {
  let cleaned = raw.trim().replace(/\\/g, "/");
  if (cleaned.length === 0) return undefined;
  cleaned = cleaned.replace(/^\/+/, "").replace(/^(?:\.\/)+/, "");
  const dsDirName = path.basename(path.resolve(dsDir));
  for (const prefix of ["design-system/", `design-systems/${dsDirName}/`, "design-systems/"]) {
    while (cleaned.startsWith(prefix)) {
      cleaned = cleaned.slice(prefix.length).replace(/^(?:\.\/)+/, "");
    }
  }
  const normalized = path.posix.normalize(cleaned);
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    path.posix.isAbsolute(normalized)
  ) {
    return undefined;
  }
  const rootAbs = path.resolve(dsDir);
  const abs = path.resolve(rootAbs, normalized);
  const rel = path.relative(rootAbs, abs);
  if (rel.length === 0 || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  if (!existsSync(abs)) return undefined;
  try {
    if (!statSync(abs).isFile()) return undefined;
  } catch (error) {
    if (isEnoentError(error)) return undefined;
    throw error;
  }
  return normalized;
}

function normalizeAssetNode(value: unknown, dsDir: string): boolean {
  if (Array.isArray(value)) {
    let changed = false;
    for (const item of value) {
      if (normalizeAssetNode(item, dsDir)) changed = true;
    }
    return changed;
  }
  if (!isPlainObject(value)) return false;

  let changed = false;

  if ("entry" in value) {
    const entry = value.entry;
    if (!("specimen" in value) && isPlainObject(entry)) {
      const candidate: JsonObject = { ...entry };
      if (typeof candidate.file === "string") {
        const resolved = resolveDsRelativeFile(candidate.file, dsDir);
        if (resolved) {
          candidate.file = resolved;
          value.specimen = candidate;
        }
      }
    }
    delete value.entry;
    changed = true;
  }

  if (isPlainObject(value.specimen)) {
    const specimen = value.specimen;
    if (typeof specimen.file === "string") {
      const resolved = resolveDsRelativeFile(specimen.file, dsDir);
      if (resolved) {
        if (specimen.file !== resolved) {
          specimen.file = resolved;
          changed = true;
        }
      } else {
        delete value.specimen;
        changed = true;
      }
    }
  }

  if (typeof value.file === "string") {
    const rawFile = value.file;
    if (/\.(tsx|jsx)$/i.test(rawFile) && !("specimen" in value)) {
      const resolved = resolveDsRelativeFile(rawFile, dsDir);
      if (resolved) {
        value.specimen = { file: resolved };
      }
    }
    delete value.file;
    changed = true;
  }

  if (typeof value.sourceFile === "string") {
    const resolved = resolveDsRelativeFile(value.sourceFile, dsDir);
    if (resolved) {
      if (value.sourceFile !== resolved) {
        value.sourceFile = resolved;
        changed = true;
      }
    } else {
      delete value.sourceFile;
      changed = true;
    }
  }

  for (const [key, child] of Object.entries(value)) {
    if (key === "specimen" || key === "entry") continue;
    if (normalizeAssetNode(child, dsDir)) changed = true;
  }
  return changed;
}

async function collectJsonFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsonFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files.sort();
}

async function normalizeDesignSystemAssetFiles(dsDir: string): Promise<boolean> {
  let changed = false;
  for (const subDir of ASSET_JSON_DIRS) {
    const files = await collectJsonFiles(path.join(dsDir, subDir));
    for (const filePath of files) {
      const raw = await readJsonFile(filePath);
      if (!isPlainObject(raw) && !Array.isArray(raw)) {
        throw new Error(
          `Invalid DesignSystem asset JSON at "${filePath}": expected object or array.`,
        );
      }
      if (normalizeAssetNode(raw, dsDir)) {
        if (await writeJsonIfChanged(filePath, raw)) changed = true;
      }
    }
  }
  return changed;
}

async function normalizeFoundationSpecimenRefs(dsDir: string): Promise<boolean> {
  let anyChanged = false;
  for (const relativePath of ["foundation/foundation.json", "foundation/perceptual.json"]) {
    const filePath = path.join(dsDir, relativePath);
    if (!existsSync(filePath)) continue;
    const raw = await readJsonFile(filePath);
    if (!isPlainObject(raw) && !Array.isArray(raw)) continue;
    let fileChanged = false;
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (!isPlainObject(node)) return;
      if (isPlainObject(node.specimen) && typeof node.specimen.file === "string") {
        const resolved = resolveDsRelativeFile(node.specimen.file, dsDir);
        if (resolved && resolved !== node.specimen.file) {
          node.specimen.file = resolved;
          fileChanged = true;
        }
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === "specimen") continue;
        visit(child);
      }
    };
    visit(raw);
    if (fileChanged && (await writeJsonIfChanged(filePath, raw))) anyChanged = true;
  }
  return anyChanged;
}

function resolveExistingImportPath(absPath: string): string | null {
  const candidates = [
    absPath,
    ...IMPORT_RESOLVE_EXTENSIONS.map((ext) => `${absPath}${ext}`),
    ...INDEX_RESOLVE_EXTENSIONS.map((ext) => path.join(absPath, `index${ext}`)),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch (error) {
      if (!isEnoentError(error)) throw error;
    }
  }
  return null;
}

async function listWorkspaceAppIds(workspaceDir: string): Promise<string[]> {
  const appsRoot = path.join(workspaceDir, "apps");
  if (!existsSync(appsRoot)) return [];
  const entries = await readdir(appsRoot, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

function rewriteSpecimenImportSpecifier(
  specifier: string,
  sourceDir: string,
  workspaceDir: string,
  appIds: string[],
): string {
  if (!specifier.startsWith(".")) return specifier;
  const targetAbs = path.resolve(sourceDir, specifier);
  if (resolveExistingImportPath(targetAbs)) return specifier;
  const relFromWorkspace = path.relative(workspaceDir, targetAbs);
  if (
    !relFromWorkspace ||
    relFromWorkspace === "." ||
    relFromWorkspace.startsWith("..") ||
    path.isAbsolute(relFromWorkspace)
  ) {
    return specifier;
  }
  const segments = relFromWorkspace.split(path.sep);
  let tailSegments: string[];
  if (segments[0] === "design-systems" && segments.length >= 2) {
    // Legacy specimen imports target `<workspace>/design-systems/src/...`; map the tail to
    // `<workspace>/apps/<appId>/src/...` when a matching app source file exists.
    tailSegments = segments.slice(1);
  } else {
    tailSegments = segments;
  }
  const tailRel = tailSegments.join(path.sep);
  if (!tailRel || tailRel.startsWith("..")) return specifier;
  for (const appId of appIds) {
    const candidateAbs = path.join(workspaceDir, "apps", appId, tailRel);
    if (!resolveExistingImportPath(candidateAbs)) continue;
    const rewritten = path.relative(sourceDir, candidateAbs).replace(/\\/g, "/");
    return rewritten.startsWith(".") ? rewritten : `./${rewritten}`;
  }
  return specifier;
}

async function repairSpecimenSourceFile(
  filePath: string,
  workspaceDir: string,
  appIds: string[],
): Promise<boolean> {
  const source = await readFile(filePath, "utf8");
  const sourceDir = path.dirname(filePath);
  const rewrite = (specifier: string): string =>
    rewriteSpecimenImportSpecifier(specifier, sourceDir, workspaceDir, appIds);
  let next = source.replace(
    RELATIVE_FROM_IMPORT_RE,
    (_full, prefix: string, quote: string, specifier: string) =>
      `${prefix}${quote}${rewrite(specifier)}${quote}`,
  );
  next = next.replace(
    RELATIVE_SIDE_EFFECT_IMPORT_RE,
    (_full, prefix: string, quote: string, specifier: string) =>
      `${prefix}${quote}${rewrite(specifier)}${quote}`,
  );
  next = next.replace(
    RELATIVE_DYNAMIC_IMPORT_RE,
    (_full, prefix: string, quote: string, specifier: string) =>
      `${prefix}${quote}${rewrite(specifier)}${quote}`,
  );
  if (next === source) return false;
  return writeTextIfChanged(filePath, next);
}

async function collectSpecimenSourceFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSpecimenSourceFiles(full)));
    } else if (entry.isFile() && /\.(tsx|jsx)$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files.sort();
}

async function repairDesignSystemSpecimenImports(dsDir: string): Promise<boolean> {
  const workspaceDir = path.resolve(dsDir, "..", "..");
  const appIds = await listWorkspaceAppIds(workspaceDir);
  if (appIds.length === 0) return false;
  let changed = false;
  const specimenFiles = await collectSpecimenSourceFiles(path.join(dsDir, "specimens"));
  for (const filePath of specimenFiles) {
    if (await repairSpecimenSourceFile(filePath, workspaceDir, appIds)) changed = true;
  }
  return changed;
}

/**
 * Convert any legacy DesignSystem manifest (`manifest.json`, `murasaki.ds.json`, or a `ds.json`
 * carrying version fields) into the canonical version-less `ds.json`, then repair legacy asset
 * references so `validateDesignSystemDir` passes.
 */
async function normalizeDesignSystemDir(dsDir: string, dsId: string): Promise<boolean> {
  if (!(await entryExists(dsDir))) return false;
  let changed = false;

  const canonicalPath = path.join(dsDir, "ds.json");
  const candidates = ["ds.json", "murasaki.ds.json", "manifest.json"];
  let sourceName: string | undefined;
  for (const name of candidates) {
    if (await entryExists(path.join(dsDir, name))) {
      sourceName = name;
      break;
    }
  }

  if (sourceName) {
    const sourcePath = path.join(dsDir, sourceName);
    const raw = await readJsonObject(sourcePath, "DesignSystem manifest");
    const fallbackCreatedAt = await pathMtimeIso(sourcePath);
    const candidate: JsonObject = {
      schemaVersion: "1",
      id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : dsId,
      name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : dsId,
      description: typeof raw.description === "string" ? raw.description : "",
      createdAt:
        typeof raw.createdAt === "string" && raw.createdAt.length > 0
          ? raw.createdAt
          : fallbackCreatedAt,
    };
    if (Array.isArray(raw.collections)) {
      candidate.collections = raw.collections;
    }
    let manifest: DesignSystemManifest;
    try {
      manifest = DesignSystemManifestSchema.parse(candidate);
    } catch (error) {
      throw new Error(`Invalid DesignSystem manifest at "${sourcePath}": ${errorMessage(error)}`, {
        cause: error,
      });
    }
    if (await writeJsonIfChanged(canonicalPath, manifest)) changed = true;
    for (const name of ["murasaki.ds.json", "manifest.json"]) {
      if (name === sourceName) continue;
      const legacyPath = path.join(dsDir, name);
      if (existsSync(legacyPath)) {
        await rm(legacyPath, { force: true });
        changed = true;
      }
    }
    if (sourceName !== "ds.json" && existsSync(sourcePath)) {
      await rm(sourcePath, { force: true });
      changed = true;
    }
  }

  if (await normalizeDesignSystemAssetFiles(dsDir)) changed = true;
  if (await normalizeFoundationSpecimenRefs(dsDir)) changed = true;
  if (await repairDesignSystemSpecimenImports(dsDir)) changed = true;
  return changed;
}

function normalizeDesignSystemRef(raw: unknown): { id: string; version: string } | undefined {
  if (!isPlainObject(raw)) return undefined;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (id.length === 0) return undefined;
  let version =
    typeof raw.version === "string" && semver.valid(raw.version) ? semver.valid(raw.version) : null;
  if (!version && typeof raw.tag === "string") {
    const rawTag = raw.tag.trim();
    const tagVersion = rawTag.startsWith("v") ? rawTag.slice(1) : rawTag;
    version = semver.valid(tagVersion);
  }
  if (!version) {
    throw new Error(
      `Cannot resolve a SemVer version for legacy DesignSystem reference "${id}" (${JSON.stringify(raw)}).`,
    );
  }
  return { id, version };
}

function normalizeAppConfig(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  const next: JsonObject = { ...raw };
  if (!Array.isArray(next.targets)) next.targets = [];
  if (!Array.isArray(next.designSystems)) next.designSystems = [];
  delete next.tag;
  return next;
}

function normalizeWorkspaceManifest(
  raw: JsonObject,
  fallbackId: string,
  fallbackCreatedAt: string,
): WorkspaceManifest {
  const apps = Array.isArray(raw.apps) ? raw.apps.map(normalizeAppConfig) : [];
  let rawRefs: unknown[] = [];
  if (Array.isArray(raw.designSystems)) {
    rawRefs = raw.designSystems;
  } else if (raw.designSystem !== undefined) {
    rawRefs = [raw.designSystem];
  }
  const refs: Array<{ id: string; version: string }> = [];
  const seenRefIds = new Set<string>();
  for (const item of rawRefs) {
    const ref = normalizeDesignSystemRef(item);
    if (!ref || seenRefIds.has(ref.id)) continue;
    seenRefIds.add(ref.id);
    refs.push(ref);
  }
  const candidate = {
    schemaVersion: "1",
    id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : fallbackId,
    name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : fallbackId,
    description: typeof raw.description === "string" ? raw.description : "",
    createdAt:
      typeof raw.createdAt === "string" && raw.createdAt.length > 0
        ? raw.createdAt
        : fallbackCreatedAt,
    runtime: "murasaki-ui-sdk" as const,
    apps,
    designSystems: refs,
  };
  try {
    return WorkspaceManifestSchema.parse(candidate);
  } catch (error) {
    throw new Error(`Invalid workspace manifest for "${fallbackId}": ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

function normalizeCanvasDocument(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid canvas document: expected a JSON object.");
  }
  const candidate: JsonObject = { ...raw, schemaVersion: "1" };
  try {
    return CanvasDocumentSchema.parse(candidate);
  } catch (error) {
    throw new Error(`Invalid canvas document: ${errorMessage(error)}`, { cause: error });
  }
}

function normalizeFlowsDocument(raw: unknown): unknown {
  const candidate = Array.isArray(raw)
    ? { schemaVersion: "1", flows: raw }
    : isPlainObject(raw)
      ? { ...raw, schemaVersion: "1", flows: Array.isArray(raw.flows) ? raw.flows : [] }
      : { schemaVersion: "1", flows: [] };
  try {
    return PresentationFlowsDocumentSchema.parse(candidate);
  } catch (error) {
    throw new Error(`Invalid flows document: ${errorMessage(error)}`, { cause: error });
  }
}

async function normalizeWorkspaceFiles(
  workspaceDir: string,
  id: string,
  options: { createMissing: boolean },
): Promise<boolean> {
  let changed = false;

  for (const [legacyName, canonicalName] of LEGACY_WORKSPACE_FILE_RENAMES) {
    const legacyPath = path.join(workspaceDir, legacyName);
    const canonicalPath = path.join(workspaceDir, canonicalName);
    if (!(await entryExists(legacyPath))) continue;
    if (!(await entryExists(canonicalPath))) {
      await rename(legacyPath, canonicalPath);
    } else {
      await rm(legacyPath, { recursive: true, force: true });
    }
    changed = true;
  }

  const trashedAt = await readTrashedAt(workspaceDir);
  const fallbackCreatedAt = trashedAt ?? (await pathMtimeIso(workspaceDir));

  const manifestPath = path.join(workspaceDir, "workspace.json");
  if (await entryExists(manifestPath)) {
    const raw = await readJsonObject(manifestPath, "workspace manifest");
    const normalized = normalizeWorkspaceManifest(raw, id, fallbackCreatedAt);
    if (await writeJsonIfChanged(manifestPath, normalized)) changed = true;
  } else if (options.createMissing) {
    const normalized = normalizeWorkspaceManifest(
      { id, name: id, description: "", createdAt: fallbackCreatedAt, apps: [], designSystems: [] },
      id,
      fallbackCreatedAt,
    );
    await writeJsonAtomic(manifestPath, normalized);
    changed = true;
  }

  const canvasPath = path.join(workspaceDir, "canvas.json");
  if (await entryExists(canvasPath)) {
    const raw = await readJsonFile(canvasPath);
    const normalized = normalizeCanvasDocument(raw);
    if (await writeJsonIfChanged(canvasPath, normalized)) changed = true;
  } else if (options.createMissing) {
    await writeJsonAtomic(canvasPath, createBlankCanvasJson());
    changed = true;
  }

  const flowsPath = path.join(workspaceDir, "flows.json");
  if (await entryExists(flowsPath)) {
    const raw = await readJsonFile(flowsPath);
    const normalized = normalizeFlowsDocument(raw);
    if (await writeJsonIfChanged(flowsPath, normalized)) changed = true;
  } else if (options.createMissing) {
    await writeJsonAtomic(flowsPath, createInitialFlowsJson());
    changed = true;
  }

  return changed;
}

async function writeWorkspaceScaffoldIfMissing(
  workspaceDir: string,
  id: string,
  name: string,
  description: string,
  createdAt: string,
): Promise<void> {
  await mkdir(workspaceDir, { recursive: true });
  const manifestPath = path.join(workspaceDir, "workspace.json");
  if (!(await entryExists(manifestPath))) {
    const manifest = normalizeWorkspaceManifest(
      { id, name, description, createdAt, apps: [], designSystems: [] },
      id,
      createdAt,
    );
    await writeJsonAtomic(manifestPath, manifest);
  }
  const canvasPath = path.join(workspaceDir, "canvas.json");
  if (!(await entryExists(canvasPath))) {
    await writeJsonAtomic(canvasPath, createBlankCanvasJson());
  }
  const flowsPath = path.join(workspaceDir, "flows.json");
  if (!(await entryExists(flowsPath))) {
    await writeJsonAtomic(flowsPath, createInitialFlowsJson());
  }
  const packagePath = path.join(workspaceDir, "package.json");
  if (!(await entryExists(packagePath))) {
    await writeJsonAtomic(packagePath, createWorkspacePackageJson(id));
  }
  const tsconfigPath = path.join(workspaceDir, "tsconfig.json");
  if (!(await entryExists(tsconfigPath))) {
    await writeJsonAtomic(tsconfigPath, createTsConfig());
  }
  await writeTextIfChanged(path.join(workspaceDir, ".gitignore"), createWorkspaceGitignore());
  await mkdir(path.join(workspaceDir, "apps"), { recursive: true });
  await mkdir(path.join(workspaceDir, "packages"), { recursive: true });
  await mkdir(path.join(workspaceDir, "design-systems"), { recursive: true });
}

async function mergeMoveEntry(src: string, dest: string): Promise<void> {
  const srcInfo = await lstat(src);
  const destInfo = await lstat(dest);
  if (
    srcInfo.isDirectory() &&
    !srcInfo.isSymbolicLink() &&
    destInfo.isDirectory() &&
    !destInfo.isSymbolicLink()
  ) {
    await mergeMoveDirectoryContents(src, dest);
    return;
  }
  await rm(src, { recursive: true, force: true });
}

async function mergeMoveDirectoryContents(srcDir: string, destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (!(await entryExists(dest))) {
      await rename(src, dest);
    } else {
      await mergeMoveEntry(src, dest);
    }
  }
  await rm(srcDir, { recursive: true, force: true });
}

async function runGit(args: string[], cwd?: string): Promise<string> {
  const result = await execa("git", args, {
    cwd,
    reject: false,
    env: { ...process.env, ...GIT_ENV },
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `Git command failed: git ${args.join(" ")} (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
}

async function migrateDesignSystemGit(
  homeDir: string,
  id: string,
  workspaceDir: string,
): Promise<boolean> {
  const gitRoot = path.join(homeDir, "git-stores");
  const legacyGitDir = path.join(gitRoot, `design-system-${id}.git`);
  const gitDir = path.join(gitRoot, `${id}.git`);
  let changed = false;
  await mkdir(gitRoot, { recursive: true });
  if (await entryExists(legacyGitDir)) {
    if (await entryExists(gitDir)) {
      await rm(legacyGitDir, { recursive: true, force: true });
    } else {
      await rename(legacyGitDir, gitDir);
    }
    changed = true;
  }
  if (!(await entryExists(gitDir))) return changed;

  const tagOutput = await runGit(["--git-dir", gitDir, "tag", "--list", "v*"]);
  const tags = tagOutput
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (tags.length > 0) {
    await runGit(["--git-dir", gitDir, "tag", "-d", ...tags]);
    changed = true;
  }

  const gitArgs = ["--git-dir", gitDir, "--work-tree", workspaceDir];
  await runGit([...gitArgs, "add", "-A"], workspaceDir);
  const status = await runGit([...gitArgs, "status", "--porcelain"], workspaceDir);
  if (status.trim().length > 0) {
    await runGit(
      [...gitArgs, "commit", "-m", "chore: migrate design system workspace to unified layout"],
      workspaceDir,
    );
    changed = true;
  }
  return changed;
}

async function migrateStoreDesignSystems(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const storeRoot = path.join(homeDir, "store", "ds");
  if (!existsSync(storeRoot)) return;
  const entries = await readdir(storeRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.includes(".tmp-")) {
      continue;
    }
    const atIndex = entry.name.lastIndexOf("@");
    if (atIndex <= 0 || atIndex === entry.name.length - 1) {
      throw new Error(`Unexpected DesignSystem store entry "${entry.name}" in "${storeRoot}".`);
    }
    const dsId = entry.name.slice(0, atIndex);
    const normalizedVersion = semver.valid(entry.name.slice(atIndex + 1));
    if (!normalizedVersion) {
      throw new Error(`Invalid DesignSystem version in store entry "${entry.name}".`);
    }
    if (!DesignSystemIdSchema.safeParse(dsId).success) {
      throw new Error(`Invalid DesignSystem id "${dsId}" in store entry "${entry.name}".`);
    }
    const sourceDir = path.join(storeRoot, entry.name);
    await makeTreeWritableRecursive(sourceDir);

    let rawManifest: JsonObject | undefined;
    for (const manifestName of ["ds.json", "murasaki.ds.json"]) {
      const manifestPath = path.join(sourceDir, manifestName);
      if (existsSync(manifestPath)) {
        rawManifest = await readJsonObject(manifestPath, "DesignSystem store manifest");
        break;
      }
    }
    if (!rawManifest) {
      throw new Error(`Missing DesignSystem manifest in store snapshot "${sourceDir}".`);
    }

    await normalizeDesignSystemDir(sourceDir, dsId);

    const releasePath = path.join(sourceDir, "release.json");
    if (!(await entryExists(releasePath))) {
      const releases = Array.isArray(rawManifest.releases) ? rawManifest.releases : [];
      const matched = releases.find((candidate) => {
        if (!isPlainObject(candidate)) return false;
        return semver.valid(String(candidate.version ?? "")) === normalizedVersion;
      });
      const release = isPlainObject(matched) ? matched : undefined;
      const publishedAt =
        typeof release?.releasedAt === "string"
          ? release.releasedAt
          : typeof release?.publishedAt === "string"
            ? release.publishedAt
            : typeof rawManifest.createdAt === "string"
              ? rawManifest.createdAt
              : new Date(0).toISOString();
      const summary: JsonObject = {};
      if (isPlainObject(release?.summary)) {
        Object.assign(summary, release.summary);
      }
      if (typeof release?.title === "string" && release.title.trim().length > 0) {
        summary.title = release.title;
      }
      if (typeof release?.notes === "string" && release.notes.trim().length > 0) {
        summary.notes = release.notes;
      }
      const releaseDocument = {
        dsId,
        name:
          typeof rawManifest.name === "string" && rawManifest.name.length > 0
            ? rawManifest.name
            : dsId,
        description: typeof rawManifest.description === "string" ? rawManifest.description : "",
        version: normalizedVersion,
        publishedAt,
        summary,
      };
      await writeJsonAtomic(releasePath, releaseDocument);
    }

    await rm(path.join(sourceDir, ".murasaki-store-ready"), { force: true });

    const destDir = path.join(homeDir, "registry", "design-systems", dsId, normalizedVersion);
    await mkdir(path.dirname(destDir), { recursive: true });
    if (await entryExists(destDir)) {
      if (existsSync(path.join(destDir, "ds.json"))) {
        await rm(sourceDir, { recursive: true, force: true });
      } else {
        await makeTreeWritableRecursive(destDir);
        await rm(destDir, { recursive: true, force: true });
        await rename(sourceDir, destDir);
      }
    } else {
      await rename(sourceDir, destDir);
    }
    await makeTreeReadOnlyRecursive(destDir);
    result.migratedStoreSnapshots.push(`${dsId}@${normalizedVersion}`);
  }
}

async function readLegacyDesignSystemIdentity(
  sourceDir: string,
  id: string,
): Promise<{ name: string; description: string; createdAt: string }> {
  for (const manifestName of ["ds.json", "murasaki.ds.json", "manifest.json"]) {
    const manifestPath = path.join(sourceDir, manifestName);
    if (!existsSync(manifestPath)) continue;
    const raw = await readJsonObject(manifestPath, "DesignSystem manifest");
    return {
      name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id,
      description: typeof raw.description === "string" ? raw.description : "",
      createdAt:
        typeof raw.createdAt === "string" && raw.createdAt.length > 0
          ? raw.createdAt
          : await pathMtimeIso(manifestPath),
    };
  }
  return { name: id, description: "", createdAt: await pathMtimeIso(sourceDir) };
}

async function migrateTopLevelDesignSystems(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const root = path.join(homeDir, "design-systems");
  if (!existsSync(root)) return;
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const id = entry.name;
    if (!DesignSystemIdSchema.safeParse(id).success) {
      throw new Error(`Invalid top-level DesignSystem id "${id}" in "${root}".`);
    }
    const sourceDir = path.join(root, id);
    const workspaceDir = path.join(homeDir, "workspaces", id);
    const identity = await readLegacyDesignSystemIdentity(sourceDir, id);
    await writeWorkspaceScaffoldIfMissing(
      workspaceDir,
      id,
      identity.name,
      identity.description,
      identity.createdAt,
    );

    for (const rootItem of [".agents", "AGENTS.md"]) {
      const src = path.join(sourceDir, rootItem);
      const dest = path.join(workspaceDir, rootItem);
      if (!(await entryExists(src))) continue;
      if (await entryExists(dest)) {
        await rm(src, { recursive: true, force: true });
      } else {
        await rename(src, dest);
      }
    }

    const targetDsDir = path.join(workspaceDir, "design-systems", id);
    if (await entryExists(sourceDir)) {
      const nestedMainDir = path.join(sourceDir, "main");
      const nestedMainInfo = (await entryExists(nestedMainDir))
        ? await lstat(nestedMainDir)
        : undefined;
      const hasRootManifest =
        existsSync(path.join(sourceDir, "ds.json")) ||
        existsSync(path.join(sourceDir, "murasaki.ds.json"));
      if (nestedMainInfo?.isDirectory() && !nestedMainInfo.isSymbolicLink() && !hasRootManifest) {
        await mergeMoveDirectoryContents(nestedMainDir, targetDsDir);
      }
      if (await entryExists(sourceDir)) {
        await mergeMoveDirectoryContents(sourceDir, targetDsDir);
      }
    }
    await mkdir(targetDsDir, { recursive: true });
    await normalizeDesignSystemDir(targetDsDir, id);
    await migrateDesignSystemGit(homeDir, id, workspaceDir);
    result.migratedDesignSystems.push(id);
  }
}

async function migrateTrashProjects(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const trashProjectsRoot = path.join(homeDir, ".trash", "projects");
  if (!existsSync(trashProjectsRoot)) return;
  const entries = await readdir(trashProjectsRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const id = entry.name;
    const oldDir = path.join(trashProjectsRoot, id);
    const newDir = path.join(homeDir, ".trash", "workspaces", id);
    await mkdir(path.dirname(newDir), { recursive: true });
    if (!(await entryExists(newDir))) {
      await rename(oldDir, newDir);
    } else {
      await mergeMoveDirectoryContents(oldDir, newDir);
    }

    const mainDir = path.join(newDir, "main");
    if (await entryExists(mainDir)) {
      const mainInfo = await lstat(mainDir);
      if (mainInfo.isDirectory() && !mainInfo.isSymbolicLink()) {
        await mergeMoveDirectoryContents(mainDir, newDir);
      }
    }

    const embeddedGitDir = path.join(newDir, ".git");
    if (await entryExists(embeddedGitDir)) {
      const externalGitDir = path.join(homeDir, "git-stores", `${id}.git`);
      await mkdir(path.dirname(externalGitDir), { recursive: true });
      if (await entryExists(externalGitDir)) {
        await rm(embeddedGitDir, { recursive: true, force: true });
      } else {
        await rename(embeddedGitDir, externalGitDir);
      }
    }

    await normalizeWorkspaceFiles(newDir, id, { createMissing: true });
    result.migratedTrashedWorkspaces.push(id);
  }
}

async function renameProjectGitStores(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const gitRoot = path.join(homeDir, "git-stores");
  if (!existsSync(gitRoot)) return;
  const entries = await readdir(gitRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const match = /^project-(.+)\.git$/.exec(entry.name);
    if (!match?.[1]) continue;
    const id = match[1];
    const oldDir = path.join(gitRoot, entry.name);
    const newDir = path.join(gitRoot, `${id}.git`);
    if (await entryExists(newDir)) {
      await rm(oldDir, { recursive: true, force: true });
    } else {
      await rename(oldDir, newDir);
    }
    result.renamedGitStores.push(`${entry.name}->${id}.git`);
  }
}

async function normalizeWorkspaceTrees(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const roots: Array<{ label: string; dir: string; createMissing: boolean }> = [
    { label: "workspaces", dir: path.join(homeDir, "workspaces"), createMissing: false },
    {
      label: ".trash/workspaces",
      dir: path.join(homeDir, ".trash", "workspaces"),
      createMissing: false,
    },
  ];
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    const entries = await readdir(root.dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const workspaceDir = path.join(root.dir, entry.name);
      if (await normalizeWorkspaceFiles(workspaceDir, entry.name, { createMissing: false })) {
        result.normalizedWorkspaces.push(`${root.label}/${entry.name}`);
      }
      const dsRoot = path.join(workspaceDir, "design-systems");
      if (!existsSync(dsRoot)) continue;
      const dsEntries = await readdir(dsRoot, { withFileTypes: true });
      for (const dsEntry of dsEntries) {
        if (!dsEntry.isDirectory() || dsEntry.name.startsWith(".")) continue;
        if (await normalizeDesignSystemDir(path.join(dsRoot, dsEntry.name), dsEntry.name)) {
          result.normalizedDesignSystems.push(`${root.label}/${entry.name}/${dsEntry.name}`);
        }
      }
    }
  }
}

function migrateStateDb(homeDir: string): boolean {
  const dbPath = path.join(homeDir, "state", "murasaki.db");
  if (!existsSync(dbPath)) return false;
  const db = new MurasakiStateDb(homeDir);
  try {
    db.getSessionMeta("__murasaki_home_migrator_probe__");
  } finally {
    db.close();
  }
  return true;
}

async function removeLegacyPaths(
  homeDir: string,
  result: MurasakiHomeMigrationResult,
): Promise<void> {
  const legacyPaths = [
    "design-systems",
    "store",
    "review-worktrees",
    path.join(".trash", "projects"),
    path.join("runtime", "workspace-ds"),
  ];
  for (const relativePath of legacyPaths) {
    const target = path.join(homeDir, relativePath);
    if (!(await entryExists(target))) continue;
    await makeTreeWritableRecursive(target);
    await rm(target, { recursive: true, force: true });
    result.removedLegacyPaths.push(relativePath);
  }
}

/**
 * Idempotently migrate a legacy Murasaki home directory into the unified single-workspace layout.
 * Step 1 preserves `state/attachments/*` and `runtime/previews/*.jpg` untouched by never targeting
 * those directories during migration or cleanup.
 */
export async function migrateMurasakiHome(homeDir: string): Promise<MurasakiHomeMigrationResult> {
  const resolvedHome = path.resolve(homeDir);
  const result: MurasakiHomeMigrationResult = {
    homeDir: resolvedHome,
    migratedStoreSnapshots: [],
    migratedDesignSystems: [],
    migratedTrashedWorkspaces: [],
    renamedGitStores: [],
    normalizedWorkspaces: [],
    normalizedDesignSystems: [],
    stateDbMigrated: false,
    removedLegacyPaths: [],
  };
  if (!existsSync(resolvedHome)) {
    return result;
  }

  await migrateStoreDesignSystems(resolvedHome, result);
  await migrateTopLevelDesignSystems(resolvedHome, result);
  await migrateTrashProjects(resolvedHome, result);
  await renameProjectGitStores(resolvedHome, result);
  await normalizeWorkspaceTrees(resolvedHome, result);
  result.stateDbMigrated = migrateStateDb(resolvedHome);
  await removeLegacyPaths(resolvedHome, result);
  return result;
}
