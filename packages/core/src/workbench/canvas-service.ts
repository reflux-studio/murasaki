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
  type DiscoveredScene,
} from "../schemas/canvas.js";
import {
  type PresentationFlowsDocument,
  PresentationFlowsDocumentSchema,
} from "../schemas/project.js";

const SCENE_FILE_RE = /\.scenes\.(?:tsx|jsx|ts|js)$/;
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".palladio"]);

export interface CanvasServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  draftService?: DraftService;
}

export interface LoadedCanvasResult {
  canvas: CanvasDocument;
  persisted: boolean;
  filePath: string;
  discoveredScenes: DiscoveredScene[];
}

export function normalizeSceneSlug(relFilePath: string): string {
  const posix = relFilePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const withoutRoot = posix.startsWith("src/scenes/")
    ? posix.slice("src/scenes/".length)
    : posix.startsWith("src/")
      ? posix.slice("src/".length)
      : posix;
  return withoutRoot.replace(SCENE_FILE_RE, "");
}

function humanizeExportName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
}

async function collectSceneFiles(rootDir: string, currentDir: string): Promise<string[]> {
  if (!existsSync(currentDir)) {
    return [];
  }
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectSceneFiles(rootDir, fullPath)));
    } else if (entry.isFile() && SCENE_FILE_RE.test(entry.name)) {
      results.push(path.relative(rootDir, fullPath).replace(/\\/g, "/"));
    }
  }

  return results.sort();
}

function extractExportedSceneNames(code: string): string[] {
  const names: string[] = [];
  try {
    const ast = parse(code, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
      errorRecovery: true,
    });
    for (const node of ast.program.body) {
      if (node.type === "ExportNamedDeclaration") {
        if (node.declaration) {
          if (node.declaration.type === "FunctionDeclaration" && node.declaration.id?.name) {
            names.push(node.declaration.id.name);
          } else if (node.declaration.type === "VariableDeclaration") {
            for (const decl of node.declaration.declarations) {
              if (decl.id.type === "Identifier") {
                names.push(decl.id.name);
              }
            }
          }
        }
        for (const spec of node.specifiers) {
          if (spec.type === "ExportSpecifier") {
            const exportedName =
              spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
            if (exportedName) {
              names.push(exportedName);
            }
          }
        }
      }
    }
  } catch {
    // Fallback regex for partially edited files
    const matches = code.matchAll(/export\s+(?:const|function)\s+([A-Z][A-Za-z0-9_]*)\b/g);
    for (const match of matches) {
      if (match[1]) names.push(match[1]);
    }
  }

  return Array.from(new Set(names.filter((name) => /^[A-Z]/.test(name))));
}

function synthesizeDefaultCanvas(discoveredScenes: DiscoveredScene[]): CanvasDocument {
  const pageId = "overview";
  const frames: Record<string, CanvasFrame> = {};

  if (discoveredScenes.length > 0) {
    discoveredScenes.forEach((scene, idx) => {
      const frameId = `scene-${idx + 1}`;
      frames[frameId] = {
        page: pageId,
        title: scene.label,
        x: idx * 1560,
        y: 0,
        w: 1440,
        h: 900,
        target: {
          kind: "scene",
          scene: scene.id,
        },
      };
    });

    return {
      schemaVersion: "1",
      activePage: pageId,
      pages: [{ id: pageId, name: "Overview" }],
      groups: {
        "discovered-scenes": {
          page: pageId,
          title: "Live Scenes",
          kind: "states",
          frames: Object.keys(frames),
        },
      },
      frames,
      edges: [],
      notes: {},
    };
  }

  return {
    schemaVersion: "1",
    activePage: pageId,
    pages: [{ id: pageId, name: "Overview" }],
    groups: {
      responsive: {
        page: pageId,
        title: "Main Route · Responsive",
        kind: "responsive",
        frames: ["desktop-home", "narrow-home"],
      },
    },
    frames: {
      "desktop-home": {
        page: pageId,
        title: "Home · Desktop 1440",
        stateTag: "desktop",
        x: 0,
        y: 0,
        w: 1440,
        h: 900,
        target: { kind: "route", route: "/" },
      },
      "narrow-home": {
        page: pageId,
        title: "Home · Narrow 390",
        stateTag: "mobile",
        x: 1520,
        y: 0,
        w: 390,
        h: 844,
        target: { kind: "route", route: "/" },
      },
    },
    edges: [],
    notes: {
      "canvas-tip": {
        page: pageId,
        kind: "sticky",
        x: 0,
        y: 952,
        w: 420,
        text: "Add native React state exports in src/scenes/*.scenes.tsx to inspect empty, error, drawer, and result states side by side on this canvas.",
      },
    },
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

  async listScenes(input: { projectId: string; draftId?: string }): Promise<DiscoveredScene[]> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const srcDir = path.join(dir, "src");
    const relFiles = await collectSceneFiles(dir, srcDir);
    const scenes: DiscoveredScene[] = [];

    for (const relFile of relFiles) {
      const code = await readFile(path.join(dir, relFile), "utf8").catch(() => "");
      const exportNames = extractExportedSceneNames(code);
      const slug = normalizeSceneSlug(relFile);
      for (const exportName of exportNames) {
        scenes.push({
          id: `${slug}/${exportName}`,
          slug,
          exportName,
          filePath: relFile,
          label: humanizeExportName(exportName),
        });
      }
    }

    return scenes;
  }

  async load(input: { projectId: string; draftId?: string }): Promise<LoadedCanvasResult> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "palladio.canvas.json");
    const discoveredScenes = await this.listScenes(input);

    if (existsSync(filePath)) {
      const raw = await readJsonFile(filePath);
      const parsed = CanvasDocumentSchema.parse(raw);
      return {
        canvas: parsed,
        persisted: true,
        filePath,
        discoveredScenes,
      };
    }

    return {
      canvas: synthesizeDefaultCanvas(discoveredScenes),
      persisted: false,
      filePath,
      discoveredScenes,
    };
  }

  async save(input: {
    projectId: string;
    draftId?: string;
    canvas: CanvasDocument;
  }): Promise<LoadedCanvasResult> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "palladio.canvas.json");
    const validated = CanvasDocumentSchema.parse(input.canvas);
    await writeJsonAtomic(filePath, validated);
    const discoveredScenes = await this.listScenes(input);
    return {
      canvas: validated,
      persisted: true,
      filePath,
      discoveredScenes,
    };
  }

  async loadFlows(input: {
    projectId: string;
    draftId?: string;
  }): Promise<PresentationFlowsDocument> {
    const { dir } = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const filePath = path.join(dir, "palladio.flows.json");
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
    const filePath = path.join(dir, "palladio.flows.json");
    const validated = PresentationFlowsDocumentSchema.parse(input.document);
    await writeJsonAtomic(filePath, validated);
    return validated;
  }
}
