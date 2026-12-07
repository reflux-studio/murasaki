import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "@babel/parser";
import { DraftService } from "../draft/service.js";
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
  draftService?: DraftService;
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

function synthesizeDefaultCanvas(discoveredModules: DiscoveredModule[]): CanvasDocument {
  const pageId = "overview";
  const pageModules = discoveredModules.filter((m) => m.file.startsWith("src/pages/"));
  const primary = pageModules[0] ?? discoveredModules[0];
  const frames: Record<string, CanvasFrame> = {};

  if (primary) {
    frames["desktop-main"] = {
      page: pageId,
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
    pages: [{ id: pageId, name: "Overview" }],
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
  readonly draftService: DraftService;

  constructor(options: CanvasServiceOptions = {}) {
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
  }

  async listModules(input: { projectId: string; draftId?: string }): Promise<DiscoveredModule[]> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const pagesDir = path.join(dir, "src", "pages");
    const srcDir = path.join(dir, "src");
    const [pageFiles, allSrcFiles] = await Promise.all([
      collectModuleFiles(dir, pagesDir),
      collectModuleFiles(dir, srcDir),
    ]);
    const orderedFiles = [...pageFiles, ...allSrcFiles.filter((f) => !pageFiles.includes(f))];

    const modules: DiscoveredModule[] = [];
    for (const relFile of orderedFiles) {
      const code = await readFile(path.join(dir, relFile), "utf8").catch(() => "");
      const { exports, hasDefault } = extractModuleExports(code);
      if (!hasDefault && exports.length === 0) continue;
      modules.push({
        file: relFile,
        label: humanizeFileLabel(relFile),
        exports,
        hasDefault,
      });
    }

    return modules;
  }

  async load(input: { projectId: string; draftId?: string }): Promise<LoadedCanvasResult> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "murasaki.canvas.json");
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
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "murasaki.canvas.json");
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
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "murasaki.flows.json");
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
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "murasaki.flows.json");
    const validated = PresentationFlowsDocumentSchema.parse(input.document);
    await writeJsonAtomic(filePath, validated);
    return validated;
  }
}
