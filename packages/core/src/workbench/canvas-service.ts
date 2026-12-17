import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "@babel/parser";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import {
  type CanvasDocument,
  CanvasDocumentSchema,
  type CanvasFrame,
  type DiscoveredModule,
} from "../schemas/canvas.js";
import {
  type PresentationFlowsDocument,
  PresentationFlowsDocumentSchema,
} from "../schemas/project.js";

const MODULE_FILE_RE = /\.(?:tsx|jsx)$/;
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".murasaki"]);

export interface CanvasServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
}

export interface LoadedCanvasResult {
  canvas: CanvasDocument;
  persisted: boolean;
  filePath: string;
  discoveredModules: DiscoveredModule[];
}

function humanizeFileLabel(relFilePath: string): string {
  const base = path.basename(relFilePath).replace(MODULE_FILE_RE, "");
  return base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
}

async function collectModuleFiles(rootDir: string, currentDir: string): Promise<string[]> {
  if (!existsSync(currentDir)) {
    return [];
  }
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectModuleFiles(rootDir, fullPath)));
    } else if (entry.isFile() && MODULE_FILE_RE.test(entry.name)) {
      results.push(path.relative(rootDir, fullPath).replace(/\\/g, "/"));
    }
  }

  return results.sort();
}

function extractModuleExports(code: string): { exports: string[]; hasDefault: boolean } {
  const named: string[] = [];
  let hasDefault = false;
  try {
    const ast = parse(code, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
      errorRecovery: true,
    });
    for (const node of ast.program.body) {
      if (node.type === "ExportDefaultDeclaration") {
        hasDefault = true;
      } else if (node.type === "ExportNamedDeclaration") {
        if (node.declaration) {
          if (node.declaration.type === "FunctionDeclaration" && node.declaration.id?.name) {
            named.push(node.declaration.id.name);
          } else if (node.declaration.type === "VariableDeclaration") {
            for (const decl of node.declaration.declarations) {
              if (decl.id.type === "Identifier") {
                named.push(decl.id.name);
              }
            }
          }
        }
        for (const spec of node.specifiers) {
          if (spec.type === "ExportSpecifier") {
            const exportedName =
              spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
            if (exportedName) {
              named.push(exportedName);
            }
          }
        }
      }
    }
  } catch {
    for (const match of code.matchAll(/export\s+(?:const|function)\s+([A-Z][A-Za-z0-9_]*)\b/g)) {
      if (match[1]) named.push(match[1]);
    }
    hasDefault = /export\s+default\b/.test(code);
  }

  return {
    exports: Array.from(new Set(named.filter((name) => /^[A-Z]/.test(name)))),
    hasDefault,
  };
}

const APP_FILE_RE = /^apps\/([^/]+)\/src\//;
const APP_PAGE_RE = /^apps\/[^/]+\/src\/pages\//;

function extractAppIdFromFile(relFile: string): string | undefined {
  const m = APP_FILE_RE.exec(relFile);
  return m?.[1];
}

function synthesizeDefaultCanvas(discoveredModules: DiscoveredModule[]): CanvasDocument {
  const pageId = "overview";
  const pageModules = discoveredModules.filter((m) => APP_PAGE_RE.test(m.file));
  const primary = pageModules[0] ?? discoveredModules[0];
  const frames: Record<string, CanvasFrame> = {};

  if (primary) {
    frames["desktop-main"] = {
      page: pageId,
      ...(primary.appId ? { appId: primary.appId } : {}),
      title: `${primary.label} · Desktop`,
      stateTag: "desktop",
      file: primary.file,
      export: primary.hasDefault ? undefined : primary.exports[0],
      props: {},
      x: 0,
      y: 0,
      w: 1280,
      h: 820,
    };
    frames["narrow-main"] = {
      page: pageId,
      ...(primary.appId ? { appId: primary.appId } : {}),
      title: `${primary.label} · Mobile 390`,
      stateTag: "mobile",
      file: primary.file,
      export: primary.hasDefault ? undefined : primary.exports[0],
      props: {},
      x: 1380,
      y: 0,
      w: 390,
      h: 820,
    };
  }

  return {
    schemaVersion: "1",
    activePage: pageId,
    pages: [{ id: pageId, name: "Overview", ...(primary?.appId ? { appId: primary.appId } : {}) }],
    groups:
      Object.keys(frames).length > 0
        ? {
            responsive: {
              page: pageId,
              title: "Responsive Overview",
              kind: "responsive",
              frames: Object.keys(frames),
            },
          }
        : {},
    frames,
    edges: [],
    notes: {},
  };
}

export class CanvasService {
  readonly projectService: ProjectService;

  constructor(options: CanvasServiceOptions = {}) {
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
  }

  private async resolveDir(input: { projectId: string; draftId?: string }): Promise<string> {
    const entry = await this.projectService.requireProjectEntry(input.projectId);
    return entry.sandboxPath;
  }

  async listModules(input: { projectId: string; draftId?: string }): Promise<DiscoveredModule[]> {
    const dir = await this.resolveDir(input);
    const appsDir = path.join(dir, "apps");
    const pageFiles: string[] = [];
    const allSrcFiles: string[] = [];

    if (existsSync(appsDir)) {
      const appEntries = await readdir(appsDir, { withFileTypes: true });
      const appNames = appEntries
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => e.name)
        .sort();
      for (const appName of appNames) {
        const pagesDir = path.join(appsDir, appName, "src", "pages");
        const srcDir = path.join(appsDir, appName, "src");
        const [appPages, appSrc] = await Promise.all([
          collectModuleFiles(dir, pagesDir),
          collectModuleFiles(dir, srcDir),
        ]);
        pageFiles.push(...appPages);
        allSrcFiles.push(...appSrc);
      }
    }

    const orderedFiles = [...pageFiles, ...allSrcFiles.filter((f) => !pageFiles.includes(f))];

    const modules: DiscoveredModule[] = [];
    for (const relFile of orderedFiles) {
      const code = await readFile(path.join(dir, relFile), "utf8").catch(() => "");
      const { exports, hasDefault } = extractModuleExports(code);
      if (!hasDefault && exports.length === 0) continue;
      const appId = extractAppIdFromFile(relFile);
      modules.push({
        file: relFile,
        ...(appId ? { appId } : {}),
        label: humanizeFileLabel(relFile),
        exports,
        hasDefault,
      });
    }

    return modules;
  }

  private resolveCanvasPath(dir: string): string {
    return path.join(dir, "canvas.json");
  }

  private resolveFlowsPath(dir: string): string {
    return path.join(dir, "flows.json");
  }

  async load(input: { projectId: string; draftId?: string }): Promise<LoadedCanvasResult> {
    const dir = await this.resolveDir(input);
    const filePath = this.resolveCanvasPath(dir);
    const discoveredModules = await this.listModules(input);

    if (existsSync(filePath)) {
      const raw = await readJsonFile(filePath);
      const parsed = CanvasDocumentSchema.parse(raw);
      return {
        canvas: parsed,
        persisted: true,
        filePath,
        discoveredModules,
      };
    }

    return {
      canvas: synthesizeDefaultCanvas(discoveredModules),
      persisted: false,
      filePath,
      discoveredModules,
    };
  }

  async save(input: {
    projectId: string;
    draftId?: string;
    canvas: CanvasDocument;
  }): Promise<LoadedCanvasResult> {
    const dir = await this.resolveDir(input);
    const filePath = this.resolveCanvasPath(dir);
    const validated = CanvasDocumentSchema.parse(input.canvas);
    await writeJsonAtomic(filePath, validated);
    const discoveredModules = await this.listModules(input);
    return {
      canvas: validated,
      persisted: true,
      filePath,
      discoveredModules,
    };
  }

  async loadFlows(input: {
    projectId: string;
    draftId?: string;
  }): Promise<PresentationFlowsDocument> {
    const dir = await this.resolveDir(input);
    const filePath = this.resolveFlowsPath(dir);
    if (!existsSync(filePath)) {
      return { schemaVersion: "1", flows: [] };
    }
    const raw = await readJsonFile(filePath);
    return PresentationFlowsDocumentSchema.parse(raw);
  }

  async saveFlows(input: {
    projectId: string;
    draftId?: string;
    document: PresentationFlowsDocument;
  }): Promise<PresentationFlowsDocument> {
    const dir = await this.resolveDir(input);
    const filePath = this.resolveFlowsPath(dir);
    const validated = PresentationFlowsDocumentSchema.parse(input.document);
    await writeJsonAtomic(filePath, validated);
    return validated;
  }
}
