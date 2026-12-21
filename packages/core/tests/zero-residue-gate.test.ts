import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DesignSystemManifestSchema } from "../src/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const FORBIDDEN_SYMBOLS = [
  "AssetKind",
  "ProjectService",
  "DesignSystemService",
  "DesignSystemEditorService",
  "ds-sync-service",
  "saveFoundation",
  "saveComponentAndSync",
  "draftId",
  "draftKey",
  "BASELINE_DRAFT_ID",
  "readOnlyBaseline",
  "switchThreadDraft",
  "AgentPermissionMode",
  "permissionMode",
  "ASK_MODE",
  "UtilityModelCompleter",
  "utilityAdapterId",
  "utilityModel",
  "utilityEffort",
  "deriveMeta",
  "store/ds",
  "runtime/workspace-ds",
  "EventSource",
  "/__murasaki/events",
  "source-map-js",
  "murasaki.canvas.json",
  "murasaki.flows.json",
] as const;

const ALLOWED_LEGACY_FIXTURE_FILES = new Set([
  "packages/core/src/workspace/home-migrator.ts",
  "packages/core/tests/home-migrator.test.ts",
  "packages/core/tests/state-db.test.ts",
  "packages/core/tests/zero-residue-gate.test.ts",
]);

const SCANNABLE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".css",
  ".html",
  ".yml",
  ".yaml",
  ".sh",
  ".txt",
]);

const SKIPPED_DIR_NAMES = new Set([
  "node_modules",
  "dist",
  "out",
  ".vite",
  ".git",
  ".turbo",
  ".DS_Store",
]);

interface ScannedFile {
  absolutePath: string;
  relativePath: string;
}

async function collectFilesRecursively(rootDir: string, output: ScannedFile[]): Promise<void> {
  if (!existsSync(rootDir)) return;
  const entries = await readdir(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIPPED_DIR_NAMES.has(entry.name)) continue;
    const absolutePath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      await collectFilesRecursively(absolutePath, output);
    } else if (entry.isFile() && SCANNABLE_EXTENSIONS.has(path.extname(entry.name))) {
      output.push({
        absolutePath,
        relativePath: path.relative(REPO_ROOT, absolutePath).split(path.sep).join("/"),
      });
    }
  }
}

async function collectScanRoots(): Promise<ScannedFile[]> {
  const roots: string[] = [];
  const packagesDir = path.join(REPO_ROOT, "packages");
  if (existsSync(packagesDir)) {
    const packages = await readdir(packagesDir, { withFileTypes: true });
    for (const pkg of packages) {
      if (!pkg.isDirectory() || pkg.name.startsWith(".")) continue;
      roots.push(path.join(packagesDir, pkg.name, "src"));
      roots.push(path.join(packagesDir, pkg.name, "tests"));
    }
  }
  roots.push(path.join(REPO_ROOT, "packages", "core", "runtime-src"));
  roots.push(path.join(REPO_ROOT, "packages", "skills"));
  roots.push(path.join(REPO_ROOT, "apps", "workbench", "src"));
  roots.push(path.join(REPO_ROOT, "apps", "workbench", "tests"));
  roots.push(path.join(REPO_ROOT, "benchmarks"));

  const files: ScannedFile[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const found: ScannedFile[] = [];
    await collectFilesRecursively(root, found);
    for (const file of found) {
      if (seen.has(file.relativePath)) continue;
      if (ALLOWED_LEGACY_FIXTURE_FILES.has(file.relativePath)) continue;
      seen.add(file.relativePath);
      files.push(file);
    }
  }
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

describe("TC-04: zero-residue gate for retired concepts and draft/permission/tool-model symbols", () => {
  it("finds zero occurrences of every retired symbol across the scanned source, test, skill and benchmark trees", async () => {
    const files = await collectScanRoots();
    expect(files.length).toBeGreaterThan(100);

    const hits: string[] = [];
    for (const file of files) {
      const content = await readFile(file.absolutePath, "utf8");
      for (const symbol of FORBIDDEN_SYMBOLS) {
        if (!content.includes(symbol)) continue;
        const lines = content.split("\n");
        for (const [lineIndex, line] of lines.entries()) {
          if (line.includes(symbol)) {
            hits.push(`${file.relativePath}:${lineIndex + 1}: [${symbol}] ${line.trim()}`);
          }
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("keeps DesignSystemManifestSchema free of legacy version fields", () => {
    const shape = DesignSystemManifestSchema.shape as Record<string, unknown>;
    expect(Object.keys(shape)).not.toContain("currentVersion");
    expect(Object.keys(shape)).not.toContain("releases");
  });
});
