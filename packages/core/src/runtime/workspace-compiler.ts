import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { parse } from "@babel/parser";
import { compile as compileTailwind } from "@tailwindcss/node";
import * as esbuild from "esbuild";
import { writeJsonAtomic } from "../infra/atomic-file.js";
import { normalizeSceneSlug } from "../workbench/canvas-service.js";
import {
  ensurePalladioRuntimeBundle,
  getPalladioCorePackageDir,
  getPalladioRuntimeExternals,
} from "./runtime-bundle.js";

const SOURCE_CODE_RE = /\.(?:tsx|jsx|ts|js)$/;
const SCENE_FILE_RE = /\.scenes\.(?:tsx|jsx|ts|js)$/;
const COMPONENT_FILE_RE = /\.(?:tsx|jsx)$/;
const CSS_FILE_RE = /\.css$/;
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".palladio"]);

export interface CompileDiagnostic {
  file?: string;
  line?: number;
  column?: number;
  text: string;
}

export interface CompiledEntryRecord {
  id: string;
  kind: "scene" | "component" | "pattern" | "app";
  label: string;
  sourceFile: string;
  exportName?: string;
  htmlPath: string;
  jsPath: string;
  urlPath: string;
}

export interface WorkspaceBuildManifest {
  schemaVersion: "1";
  status: "compiling" | "ready" | "error";
  buildId: number;
  builtAt: string;
  durationMs: number;
  distDir: string;
  errors: CompileDiagnostic[];
  scenes: CompiledEntryRecord[];
  components: CompiledEntryRecord[];
  patterns: CompiledEntryRecord[];
  appEntry: CompiledEntryRecord | null;
}

export interface WorkspaceCompilerOptions {
  workspaceDir: string;
  cacheRootDir?: string;
}

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "entry";
}

export function sceneIdToFileSlug(sceneId: string): string {
  const [slugPart, exportPart] = sceneId.split("/");
  if (!exportPart) {
    return sanitizeFileSegment(sceneId);
  }
  return `${sanitizeFileSegment(slugPart ?? "scene")}--${sanitizeFileSegment(exportPart)}`;
}

function humanizeName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
}

async function collectFiles(
  rootDir: string,
  currentDir: string,
  pattern: RegExp,
): Promise<string[]> {
  if (!existsSync(currentDir)) {
    return [];
  }
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(rootDir, full, pattern)));
    } else if (entry.isFile() && pattern.test(entry.name)) {
      results.push(path.relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

function extractExports(code: string): { named: string[]; hasDefault: boolean } {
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
    for (const m of code.matchAll(/export\s+(?:const|function)\s+([A-Z][A-Za-z0-9_]*)\b/g)) {
      if (m[1]) named.push(m[1]);
    }
    hasDefault = /export\s+default\b/.test(code);
  }
  return {
    named: Array.from(new Set(named.filter((n) => /^[A-Z]/.test(n)))),
    hasDefault,
  };
}

function createLiveReloadScript(buildId: number): string {
  return `<script>
(function(){
  if (location.protocol !== "http:" && location.protocol !== "https:") return;
  var currentId = ${buildId};
  function connect() {
    try {
      var es = new EventSource("/__palladio/events");
      es.addEventListener("build", function(e) {
        try {
          var data = JSON.parse(e.data);
          if (data && data.status === "ready" && typeof data.buildId === "number" && data.buildId > currentId) {
            location.reload();
          }
        } catch {}
      });
    } catch {}
  }
  if (document.readyState === "complete") {
    setTimeout(connect, 650);
  } else {
    window.addEventListener("load", function() { setTimeout(connect, 650); }, { once: true });
  }
})();
</script>`;
}

function buildHtmlDocument(input: {
  title: string;
  runtimeHref: string;
  stylesHref: string;
  scriptHref: string;
  buildId: number;
}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${input.title.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title>
    <link rel="stylesheet" href="${input.stylesHref}" />
  </head>
  <body>
    <div id="root"></div>
    <script src="${input.runtimeHref}"></script>
    <script src="${input.scriptHref}"></script>
    ${createLiveReloadScript(input.buildId)}
  </body>
</html>
`;
}

function createSceneEntrySource(importPath: string, exportName: string): string {
  return `import { createRoot } from "react-dom/client";
import { ${exportName} as TargetScene } from ${JSON.stringify(importPath)};
const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<TargetScene />);
}
`;
}

function createAppEntrySource(importPath: string, exportName: string | null): string {
  const importStmt = exportName
    ? `import { ${exportName} as TargetApp } from ${JSON.stringify(importPath)};`
    : `import TargetApp from ${JSON.stringify(importPath)};`;
  return `import { createRoot } from "react-dom/client";
${importStmt}
const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<TargetApp />);
}
`;
}

function createGalleryEntrySource(
  importPath: string,
  exportName: string | null,
  label: string,
  kind: "component" | "pattern",
): string {
  const importStmt = exportName
    ? `import { ${exportName} as Target } from ${JSON.stringify(importPath)};`
    : `import Target from ${JSON.stringify(importPath)};`;
  const isPreviewWrapper = Boolean(
    exportName && /(?:Preview|Gallery|Demo|Example)$/.test(exportName),
  );
  return `import { Component, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
${importStmt}

class PreviewBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, fontFamily: "ui-monospace, monospace", fontSize: 12, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 10 }}>
          Preview error: {String(this.state.error?.message || this.state.error)}
        </div>
      );
    }
    return this.props.children;
  }
}

function readInitialProps() {
  try {
    const raw = new URLSearchParams(window.location.search).get("props");
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function GalleryStage() {
  const [liveProps, setLiveProps] = useState(readInitialProps);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.source !== "palladio-host") return;
      if (msg.type === "set-component-props" && msg.props && typeof msg.props === "object") {
        setLiveProps({ ...msg.props });
      }
    };
    window.addEventListener("message", onMessage);
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ source: "palladio-preview", type: "gallery-ready" }, "*");
    }
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const isPreviewWrapper = ${JSON.stringify(isPreviewWrapper)};
  const hasExplicitChildren = Object.prototype.hasOwnProperty.call(liveProps, "children");

  return (
    <div
      style={{
        minHeight: "100vh",
        padding: ${kind === "component" ? 28 : 20},
        display: "flex",
        flexDirection: "column",
        gap: 16,
        alignItems: ${kind === "component" ? '"center"' : '"stretch"'},
        justifyContent: ${kind === "component" ? '"center"' : '"flex-start"'},
        background: "var(--semantic-bg-canvas, #faf9f7)",
        color: "var(--semantic-text-primary, #0f172a)",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <PreviewBoundary key={JSON.stringify(liveProps)}>
        {isPreviewWrapper || hasExplicitChildren ? (
          <Target {...liveProps} />
        ) : (
          <Target {...liveProps}>${label}</Target>
        )}
      </PreviewBoundary>
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<GalleryStage />);
}
`;
}

function createPalladioEsbuildPlugin(
  workspaceDir: string,
  corePkgDir: string,
  runtimeExternals: Set<string>,
): esbuild.Plugin {
  return {
    name: "palladio-runtime-resolver",
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, async (args) => {
        if (args.pluginData?.skipPalladioResolve) {
          return null;
        }
        if (runtimeExternals.has(args.path)) {
          return { path: args.path, namespace: "palladio-runtime" };
        }
        // Resolve icons and any shared host utility from @palladio/core's bundled dependencies
        if (args.path === "lucide-react" || args.path.startsWith("lucide-react/")) {
          const resolved = await build.resolve(args.path, {
            resolveDir: corePkgDir,
            kind: "import-statement",
            pluginData: { skipPalladioResolve: true },
          });
          if (resolved.errors.length === 0) {
            return resolved;
          }
        }
        // Fallback: if workspace happens to have its own local node_modules, resolve from there
        if (existsSync(path.join(workspaceDir, "node_modules"))) {
          const localResolved = await build.resolve(args.path, {
            resolveDir: workspaceDir,
            kind: args.kind,
            pluginData: { skipPalladioResolve: true },
          });
          if (localResolved.errors.length === 0) {
            return localResolved;
          }
        }
        return null;
      });

      build.onLoad({ filter: /.*/, namespace: "palladio-runtime" }, (args) => ({
        contents: `module.exports = window.__PALLADIO_RUNTIME__[${JSON.stringify(args.path)}];`,
        loader: "js",
      }));
    },
  };
}

/**
 * In-process esbuild + Tailwind v4 compiler that turns a zero-node_modules Palladio workspace
 * into self-contained static HTML + JS + CSS artifacts under `<workspace>/.palladio/dist/`.
 */
export class WorkspaceCompiler {
  readonly workspaceDir: string;
  readonly distDir: string;
  private readonly entriesDir: string;
  private readonly cacheRootDir?: string;
  private buildId = 0;
  private lastManifest: WorkspaceBuildManifest | null = null;
  private runtimeWrittenHash: string | null = null;
  private tailwindCompilerPromise: Promise<Awaited<ReturnType<typeof compileTailwind>>> | null =
    null;

  constructor(options: WorkspaceCompilerOptions) {
    this.workspaceDir = path.resolve(options.workspaceDir);
    this.distDir = path.join(this.workspaceDir, ".palladio", "dist");
    this.entriesDir = path.join(this.workspaceDir, ".palladio", ".entries");
    this.cacheRootDir = options.cacheRootDir;
  }

  getLastManifest(): WorkspaceBuildManifest | null {
    return this.lastManifest;
  }

  private async getTailwindCompiler() {
    if (!this.tailwindCompilerPromise) {
      const corePkgDir = getPalladioCorePackageDir();
      const twBase = path.join(corePkgDir, "node_modules", "tailwindcss", "index.css");
      const twCss = existsSync(twBase) ? `@import "${twBase}";\n` : '@import "tailwindcss";\n';
      this.tailwindCompilerPromise = compileTailwind(twCss, {
        base: corePkgDir,
        onDependency: () => {},
      });
    }
    return this.tailwindCompilerPromise;
  }

  private async compileCss(uiSdkWebCss: string): Promise<string> {
    const srcDir = path.join(this.workspaceDir, "src");
    const [sourceFiles, cssFiles] = await Promise.all([
      collectFiles(this.workspaceDir, srcDir, SOURCE_CODE_RE),
      collectFiles(this.workspaceDir, srcDir, CSS_FILE_RE),
    ]);

    const candidateSet = new Set<string>();
    const tokenRe = /[A-Za-z0-9_:\-[\]/.!%(),#]+/g;
    for (const rel of sourceFiles) {
      const text = await readFile(path.join(this.workspaceDir, rel), "utf8").catch(() => "");
      for (const m of text.matchAll(tokenRe)) {
        if (m[0].length <= 80) {
          candidateSet.add(m[0]);
        }
      }
    }

    let compiledTw = "";
    try {
      const twCompiler = await this.getTailwindCompiler();
      compiledTw = twCompiler.build(Array.from(candidateSet));
    } catch {
      compiledTw = "";
    }

    // Load tokens.css first, then any other workspace CSS files
    const sortedCss = [...cssFiles].sort((a, b) => {
      const aTokens = a.endsWith("tokens.css") ? 0 : 1;
      const bTokens = b.endsWith("tokens.css") ? 0 : 1;
      return aTokens - bTokens || a.localeCompare(b);
    });
    const workspaceCssParts: string[] = [];
    for (const rel of sortedCss) {
      const content = await readFile(path.join(this.workspaceDir, rel), "utf8").catch(() => "");
      if (content.trim()) {
        workspaceCssParts.push(`/* ${rel} */\n${content}`);
      }
    }

    return [uiSdkWebCss, compiledTw, ...workspaceCssParts].filter(Boolean).join("\n\n");
  }

  async compile(): Promise<WorkspaceBuildManifest> {
    const startedAt = performance.now();
    this.buildId += 1;
    const currentBuildId = this.buildId;

    const runtime = await ensurePalladioRuntimeBundle(this.cacheRootDir);
    const corePkgDir = getPalladioCorePackageDir();
    const externalsSet = new Set(getPalladioRuntimeExternals());

    await Promise.all([
      mkdir(path.join(this.distDir, "scenes"), { recursive: true }),
      mkdir(path.join(this.distDir, "components"), { recursive: true }),
      mkdir(path.join(this.distDir, "patterns"), { recursive: true }),
      mkdir(this.entriesDir, { recursive: true }),
    ]);

    const runtimeOutPath = path.join(this.distDir, "runtime.js");
    if (this.runtimeWrittenHash !== runtime.versionHash || !existsSync(runtimeOutPath)) {
      await writeFile(runtimeOutPath, runtime.runtimeJs, "utf8");
      this.runtimeWrittenHash = runtime.versionHash;
    }

    const srcDir = path.join(this.workspaceDir, "src");
    const [sceneFiles, componentFiles, patternFiles] = await Promise.all([
      collectFiles(this.workspaceDir, srcDir, SCENE_FILE_RE),
      collectFiles(this.workspaceDir, path.join(srcDir, "components"), COMPONENT_FILE_RE),
      collectFiles(this.workspaceDir, path.join(srcDir, "patterns"), COMPONENT_FILE_RE),
    ]);

    const entryPoints: Record<string, string> = {};
    const scenes: CompiledEntryRecord[] = [];
    const components: CompiledEntryRecord[] = [];
    const patterns: CompiledEntryRecord[] = [];
    let appEntry: CompiledEntryRecord | null = null;

    // 1. Scene entries
    for (const relFile of sceneFiles) {
      const code = await readFile(path.join(this.workspaceDir, relFile), "utf8");
      const { named } = extractExports(code);
      const slug = normalizeSceneSlug(relFile);
      for (const exportName of named) {
        const sceneId = `${slug}/${exportName}`;
        const fileSlug = sceneIdToFileSlug(sceneId);
        const entryKey = `scenes/${fileSlug}`;
        const entryAbs = path.join(this.entriesDir, `scene-${fileSlug}.tsx`);
        const relImport = path
          .relative(this.entriesDir, path.join(this.workspaceDir, relFile))
          .replace(/\\/g, "/");
        await writeFile(
          entryAbs,
          createSceneEntrySource(
            relImport.startsWith(".") ? relImport : `./${relImport}`,
            exportName,
          ),
          "utf8",
        );
        entryPoints[entryKey] = entryAbs;
        scenes.push({
          id: sceneId,
          kind: "scene",
          label: humanizeName(exportName),
          sourceFile: relFile,
          exportName,
          htmlPath: `scenes/${fileSlug}.html`,
          jsPath: `scenes/${fileSlug}.js`,
          urlPath: `/scenes/${fileSlug}.html`,
        });
      }
    }

    // 2. Component gallery entries
    for (const relFile of componentFiles) {
      if (SCENE_FILE_RE.test(relFile)) continue;
      const code = await readFile(path.join(this.workspaceDir, relFile), "utf8");
      const { named, hasDefault } = extractExports(code);
      const preferredExport =
        named.find((n) => /Preview$|Gallery$|Demo$|Example$/.test(n)) ??
        named[0] ??
        (hasDefault ? null : undefined);
      if (preferredExport === undefined) continue;
      const baseSlug = sanitizeFileSegment(
        path.basename(relFile).replace(COMPONENT_FILE_RE, ""),
      ).toLowerCase();
      const entryKey = `components/${baseSlug}`;
      const entryAbs = path.join(this.entriesDir, `component-${baseSlug}.tsx`);
      const relImport = path
        .relative(this.entriesDir, path.join(this.workspaceDir, relFile))
        .replace(/\\/g, "/");
      const label = humanizeName(preferredExport ?? baseSlug);
      await writeFile(
        entryAbs,
        createGalleryEntrySource(
          relImport.startsWith(".") ? relImport : `./${relImport}`,
          preferredExport,
          label,
          "component",
        ),
        "utf8",
      );
      entryPoints[entryKey] = entryAbs;
      components.push({
        id: baseSlug,
        kind: "component",
        label,
        sourceFile: relFile,
        exportName: preferredExport ?? undefined,
        htmlPath: `components/${baseSlug}.html`,
        jsPath: `components/${baseSlug}.js`,
        urlPath: `/components/${baseSlug}.html`,
      });
    }

    // 3. Pattern gallery entries
    for (const relFile of patternFiles) {
      if (SCENE_FILE_RE.test(relFile)) continue;
      const code = await readFile(path.join(this.workspaceDir, relFile), "utf8");
      const { named, hasDefault } = extractExports(code);
      const preferredExport =
        named.find((n) => /Preview$|Demo$|Example$/.test(n)) ??
        named[0] ??
        (hasDefault ? null : undefined);
      if (preferredExport === undefined) continue;
      const baseSlug = sanitizeFileSegment(
        path.basename(relFile).replace(COMPONENT_FILE_RE, ""),
      ).toLowerCase();
      const entryKey = `patterns/${baseSlug}`;
      const entryAbs = path.join(this.entriesDir, `pattern-${baseSlug}.tsx`);
      const relImport = path
        .relative(this.entriesDir, path.join(this.workspaceDir, relFile))
        .replace(/\\/g, "/");
      const label = humanizeName(preferredExport ?? baseSlug);
      await writeFile(
        entryAbs,
        createGalleryEntrySource(
          relImport.startsWith(".") ? relImport : `./${relImport}`,
          preferredExport,
          label,
          "pattern",
        ),
        "utf8",
      );
      entryPoints[entryKey] = entryAbs;
      patterns.push({
        id: baseSlug,
        kind: "pattern",
        label,
        sourceFile: relFile,
        exportName: preferredExport ?? undefined,
        htmlPath: `patterns/${baseSlug}.html`,
        jsPath: `patterns/${baseSlug}.js`,
        urlPath: `/patterns/${baseSlug}.html`,
      });
    }

    // 4. App entry (Present Mode + `/` default route)
    const appCandidates = ["src/App.tsx", "src/App.jsx", "src/pages/HomePage.tsx"];
    const foundAppRel = appCandidates.find((rel) => existsSync(path.join(this.workspaceDir, rel)));
    if (foundAppRel) {
      const code = await readFile(path.join(this.workspaceDir, foundAppRel), "utf8");
      const { named, hasDefault } = extractExports(code);
      const appExport = named.includes("App")
        ? "App"
        : (named[0] ?? (hasDefault ? null : undefined));
      if (appExport !== undefined) {
        const entryAbs = path.join(this.entriesDir, "app-entry.tsx");
        const relImport = path
          .relative(this.entriesDir, path.join(this.workspaceDir, foundAppRel))
          .replace(/\\/g, "/");
        await writeFile(
          entryAbs,
          createAppEntrySource(relImport.startsWith(".") ? relImport : `./${relImport}`, appExport),
          "utf8",
        );
        entryPoints.app = entryAbs;
        appEntry = {
          id: "app",
          kind: "app",
          label: "App",
          sourceFile: foundAppRel,
          exportName: appExport ?? undefined,
          htmlPath: "app.html",
          jsPath: "app.js",
          urlPath: "/app.html",
        };
      }
    }

    const diagnostics: CompileDiagnostic[] = [];
    if (Object.keys(entryPoints).length > 0) {
      try {
        await esbuild.build({
          entryPoints,
          bundle: true,
          minify: true,
          sourcemap: true,
          format: "iife",
          platform: "browser",
          target: ["es2022"],
          jsx: "automatic",
          outdir: this.distDir,
          plugins: [createPalladioEsbuildPlugin(this.workspaceDir, corePkgDir, externalsSet)],
          logLevel: "silent",
        });
      } catch (error) {
        const buildFailure = error as { errors?: esbuild.Message[] };
        if (Array.isArray(buildFailure.errors) && buildFailure.errors.length > 0) {
          for (const msg of buildFailure.errors) {
            diagnostics.push({
              file: msg.location?.file
                ? path
                    .relative(this.workspaceDir, path.resolve(msg.location.file))
                    .replace(/\\/g, "/")
                : undefined,
              line: msg.location?.line,
              column: msg.location?.column,
              text: msg.text,
            });
          }
        } else {
          diagnostics.push({
            text: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    if (diagnostics.length === 0) {
      const compiledCss = await this.compileCss(runtime.uiSdkWebCss);
      await writeFile(path.join(this.distDir, "styles.css"), compiledCss, "utf8");

      const htmlWrites: Promise<void>[] = [];
      for (const sc of scenes) {
        htmlWrites.push(
          writeFile(
            path.join(this.distDir, sc.htmlPath),
            buildHtmlDocument({
              title: sc.label,
              runtimeHref: "../runtime.js",
              stylesHref: "../styles.css",
              scriptHref: `./${path.basename(sc.jsPath)}`,
              buildId: currentBuildId,
            }),
            "utf8",
          ),
        );
      }
      for (const comp of components) {
        htmlWrites.push(
          writeFile(
            path.join(this.distDir, comp.htmlPath),
            buildHtmlDocument({
              title: `${comp.label} · Component`,
              runtimeHref: "../runtime.js",
              stylesHref: "../styles.css",
              scriptHref: `./${path.basename(comp.jsPath)}`,
              buildId: currentBuildId,
            }),
            "utf8",
          ),
        );
      }
      for (const pat of patterns) {
        htmlWrites.push(
          writeFile(
            path.join(this.distDir, pat.htmlPath),
            buildHtmlDocument({
              title: `${pat.label} · Pattern`,
              runtimeHref: "../runtime.js",
              stylesHref: "../styles.css",
              scriptHref: `./${path.basename(pat.jsPath)}`,
              buildId: currentBuildId,
            }),
            "utf8",
          ),
        );
      }
      if (appEntry) {
        const appHtml = buildHtmlDocument({
          title: "Palladio Prototype",
          runtimeHref: "./runtime.js",
          stylesHref: "./styles.css",
          scriptHref: "./app.js",
          buildId: currentBuildId,
        });
        htmlWrites.push(writeFile(path.join(this.distDir, "app.html"), appHtml, "utf8"));
        htmlWrites.push(writeFile(path.join(this.distDir, "index.html"), appHtml, "utf8"));
      }
      await Promise.all(htmlWrites);
    }

    const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;
    const manifest: WorkspaceBuildManifest = {
      schemaVersion: "1",
      status: diagnostics.length > 0 ? "error" : "ready",
      buildId: currentBuildId,
      builtAt: new Date().toISOString(),
      durationMs,
      distDir: this.distDir,
      errors: diagnostics,
      scenes,
      components,
      patterns,
      appEntry,
    };

    this.lastManifest = manifest;
    await writeJsonAtomic(path.join(this.distDir, "build-manifest.json"), manifest);
    return manifest;
  }
}
