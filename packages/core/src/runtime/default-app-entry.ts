import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { readJsonFile } from "../infra/atomic-file.js";
import { WorkspaceManifestSchema } from "../schemas/workspace.js";

const DISCOVERY_IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".murasaki"]);

export interface DefaultAppEntry {
  file: string;
  appId: string;
}

function isMissingPathError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

async function isDirectory(dirPath: string): Promise<boolean> {
  try {
    return (await stat(dirPath)).isDirectory();
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

/**
 * Read the declared App IDs from `workspace.json` if present. Returns `undefined` when the
 * workspace has no manifest (legacy directory), otherwise validates the manifest and surfaces
 * parse/schema failures with the exact file path.
 */
export async function getDeclaredWorkspaceAppIds(rootDir: string): Promise<string[] | undefined> {
  const workspaceDir = path.resolve(rootDir);
  const manifestPath = path.join(workspaceDir, "workspace.json");
  if (!existsSync(manifestPath)) return undefined;
  try {
    const manifest = WorkspaceManifestSchema.parse(await readJsonFile(manifestPath));
    return manifest.apps.map((app) => app.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid workspace.json at "${manifestPath}": ${message}`, {
      cause: error,
    });
  }
}

/**
 * Shared default App/page entry discovery used by both live preview (`/`) and offline static
 * export. Scans `apps/<appId>/src/pages/*.tsx|jsx` (preferring `HomePage`, then `Index`) and
 * falls back to `apps/<appId>/src/App.tsx|jsx`. When `declaredAppIds` is provided, only Apps
 * declared in `workspace.json#apps[]` are considered.
 */
export async function findDefaultAppEntry(
  rootDir: string,
  declaredAppIds?: string[],
): Promise<DefaultAppEntry | null> {
  const workspaceDir = path.resolve(rootDir);
  const appsDir = path.join(workspaceDir, "apps");
  if (!(await isDirectory(appsDir))) return null;

  let appDirs: string[];
  if (declaredAppIds !== undefined) {
    appDirs = [];
    for (const appId of declaredAppIds) {
      if (!appId || appId.startsWith(".") || DISCOVERY_IGNORED_DIRS.has(appId)) continue;
      const appPath = path.join(appsDir, appId);
      const rel = path.relative(appsDir, appPath);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      if (await isDirectory(appPath)) {
        appDirs.push(appId);
      }
    }
  } else {
    try {
      const entries = await readdir(appsDir, { withFileTypes: true });
      appDirs = entries
        .filter(
          (entry) =>
            entry.isDirectory() &&
            !entry.name.startsWith(".") &&
            !DISCOVERY_IGNORED_DIRS.has(entry.name),
        )
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if (isMissingPathError(error)) return null;
      throw error;
    }
  }

  for (const appId of appDirs) {
    const appRoot = path.join(appsDir, appId);
    const pagesDir = path.join(appRoot, "src", "pages");
    if (await isDirectory(pagesDir)) {
      let pages: string[] = [];
      try {
        const entries = await readdir(pagesDir, { withFileTypes: true });
        pages = entries
          .filter(
            (entry) =>
              entry.isFile() &&
              (entry.name.endsWith(".tsx") || entry.name.endsWith(".jsx")) &&
              !entry.name.endsWith(".specimen.tsx"),
          )
          .map((entry) => entry.name)
          .sort();
      } catch (error) {
        if (!isMissingPathError(error)) throw error;
      }
      const preferred =
        pages.find((name) => /^HomePage\.(?:tsx|jsx)$/.test(name)) ??
        pages.find((name) => /^Index\.(?:tsx|jsx)$/.test(name)) ??
        pages[0];
      if (preferred) {
        return { file: `apps/${appId}/src/pages/${preferred}`, appId };
      }
    }
    for (const appFile of ["src/App.tsx", "src/App.jsx"]) {
      const rel = `apps/${appId}/${appFile}`;
      if (existsSync(path.join(workspaceDir, rel))) {
        return { file: rel, appId };
      }
    }
  }
  return null;
}
