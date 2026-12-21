import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { compile as compileTailwind } from "@tailwindcss/node";
import * as esbuild from "esbuild";
import { resolveCodeReactFile, resolveWorkspaceDesignSystem } from "../design-system/resolver.js";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import { readJsonFile } from "../infra/atomic-file.js";
import { CanvasDocumentSchema } from "../schemas/canvas.js";
import { findDefaultAppEntry, getDeclaredWorkspaceAppIds } from "./default-app-entry.js";
import { getMurasakiCorePackageDir, getUiSdkReactSubpaths } from "./runtime-bundle.js";

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".murasaki"]);
const SOURCE_CODE_RE = /\.(?:tsx|jsx|ts|js)$/;
const CSS_FILE_RE = /\.css$/;

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "page";
}

async function collectFiles(
  rootDir: string,
  currentDir: string,
  pattern: RegExp,
): Promise<string[]> {
  if (!existsSync(currentDir)) return [];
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

function extractTailwindCandidates(texts: string[]): string[] {
  const set = new Set<string>();
  const re = /[A-Za-z0-9_:@[\]/.#%-]+/g;
  for (const t of texts) {
    for (const m of t.matchAll(re)) {
      if (m[0] && m[0].length >= 2 && m[0].length <= 96) set.add(m[0]);
    }
  }
  return Array.from(set);
}

export interface StaticExportResult {
  distDir: string;
  routes: Record<string, string>;
  files: string[];
}

/**
 * Offline `file://` static HTML exporter (ADR-0005).
 *
 * Daily preview uses zero-bundler Native ESM; bundling happens ONLY here when exporting a
 * self-contained folder that can be double-clicked over `file://` without any HTTP server.
 * Injects `window.__MURASAKI_ROUTES__` so `@murasaki/runtime`'s `useRouter()` navigates
 * across exported pages identically to Present Mode.
 */
export async function exportStaticHtmlBundle(options: {
  workspaceDir: string;
  outDir: string;
  homeDir?: string;
}): Promise<StaticExportResult> {
  const workspaceDir = path.resolve(options.workspaceDir);
  const outDir = path.resolve(options.outDir);
  const corePkgDir = getMurasakiCorePackageDir();
  const runtimeSourcePath = path.join(corePkgDir, "runtime-src", "murasaki-runtime.tsx");
  const subpaths = getUiSdkReactSubpaths();
  const resolvedDs = await resolveWorkspaceDesignSystem({
    workspaceDir,
    homeDir: options.homeDir,
  }).catch(() => null);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, "frames"), { recursive: true });

  const stagingDir = path.join(outDir, ".staging");
  await mkdir(stagingDir, { recursive: true });

  // 1. Collect frames from canvas.json (or fall back to apps/main/src/App.tsx)
  const canvasPath = path.join(workspaceDir, "canvas.json");
  const targets: Array<{
    id: string;
    title: string;
    file: string;
    exportName?: string;
    props?: Record<string, unknown>;
    appId?: string;
  }> = [];

  if (existsSync(canvasPath)) {
    try {
      const doc = CanvasDocumentSchema.parse(await readJsonFile(canvasPath));
      const pageAppMap = new Map(doc.pages.map((p) => [p.id, p.appId]));
      for (const [id, frame] of Object.entries(doc.frames)) {
        targets.push({
          id,
          title: frame.title,
          file: frame.file,
          exportName: frame.export,
          props: frame.props,
          appId: frame.appId ?? pageAppMap.get(frame.page),
        });
      }
    } catch {
      // Fall back to default app entry
    }
  }

  if (targets.length === 0) {
    const declaredAppIds = await getDeclaredWorkspaceAppIds(workspaceDir);
    const appEntry = await findDefaultAppEntry(workspaceDir, declaredAppIds);
    if (appEntry) {
      targets.push({
        id: "index",
        title: "App",
        file: appEntry.file,
        appId: appEntry.appId,
      });
    }
  }

  // 2. Build single offline IIFE runtime exposing window.__MURASAKI_RUNTIME__
  const runtimeExternals = new Set([
    "react",
    "react/jsx-runtime",
    "react/jsx-dev-runtime",
    "react-dom",
    "react-dom/client",
    "@ui-sdk/core",
    ...subpaths.map((s) => `@ui-sdk/react/${s}`),
    "lucide-react",
    "@murasaki/runtime",
  ]);

  const runtimeEntryLines = [
    'import * as React from "react";',
    'import * as ReactJsx from "react/jsx-runtime";',
    "const ReactJsxDev = {",
    "  Fragment: ReactJsx.Fragment,",
    "  jsxDEV(type: unknown, props: unknown, key: unknown, isStaticChildren?: boolean) {",
    "    return (isStaticChildren ? ReactJsx.jsxs : ReactJsx.jsx)(type, props, key);",
    "  },",
    "};",
    'import * as ReactDom from "react-dom";',
    'import * as ReactDomClient from "react-dom/client";',
    'import * as UiSdkCore from "@ui-sdk/core";',
    'import * as LucideReact from "lucide-react";',
    `import * as MurasakiRuntime from ${JSON.stringify(runtimeSourcePath)};`,
    ...subpaths.map((s, i) => `import * as UiSdk_${i} from "@ui-sdk/react/${s}";`),
    "window.__MURASAKI_RUNTIME__ = {",
    '  "react": React,',
    '  "react/jsx-runtime": ReactJsx,',
    '  "react/jsx-dev-runtime": ReactJsxDev,',
    '  "react-dom": ReactDom,',
    '  "react-dom/client": ReactDomClient,',
    '  "@ui-sdk/core": UiSdkCore,',
    '  "lucide-react": LucideReact,',
    '  "@murasaki/runtime": MurasakiRuntime,',
    ...subpaths.map((s, i) => `  "@ui-sdk/react/${s}": UiSdk_${i},`),
    "};",
  ];

  const runtimeBuild = await esbuild.build({
    stdin: {
      contents: runtimeEntryLines.join("\n"),
      resolveDir: corePkgDir,
      loader: "tsx",
    },
    bundle: true,
    minify: true,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    jsx: "automatic",
    jsxImportSource: "react",
    nodePaths: [path.join(corePkgDir, "node_modules")],
    define: { "process.env.NODE_ENV": '"production"' },
    write: false,
    logLevel: "silent",
  });
  await writeFile(path.join(outDir, "runtime.js"), runtimeBuild.outputFiles[0]?.text ?? "", "utf8");

  // 3. Build shared styles.css (Tailwind + workspace CSS) and per-app token CSS
  const appsDir = path.join(workspaceDir, "apps");
  const packagesDir = path.join(workspaceDir, "packages");
  const localDsDir = path.join(workspaceDir, "design-systems");
  const [appsCodeFiles, appsCssFiles, pkgsCodeFiles, localDsCodeFiles] = await Promise.all([
    collectFiles(workspaceDir, appsDir, SOURCE_CODE_RE),
    collectFiles(workspaceDir, appsDir, CSS_FILE_RE),
    collectFiles(workspaceDir, packagesDir, SOURCE_CODE_RE),
    collectFiles(workspaceDir, localDsDir, SOURCE_CODE_RE),
  ]);
  const upstreamCodeAbs: string[] = [];
  if (resolvedDs) {
    for (const up of resolvedDs.upstreams) {
      const files = await collectFiles(up.rootDir, path.join(up.rootDir, "code"), SOURCE_CODE_RE);
      for (const f of files) upstreamCodeAbs.push(path.join(up.rootDir, f));
    }
  }
  const [codeTexts, cssParts] = await Promise.all([
    Promise.all([
      ...appsCodeFiles.map((f) => readFile(path.join(workspaceDir, f), "utf8").catch(() => "")),
      ...pkgsCodeFiles.map((f) => readFile(path.join(workspaceDir, f), "utf8").catch(() => "")),
      ...localDsCodeFiles.map((f) => readFile(path.join(workspaceDir, f), "utf8").catch(() => "")),
      ...upstreamCodeAbs.map((abs) => readFile(abs, "utf8").catch(() => "")),
    ]),
    Promise.all(
      appsCssFiles.map(async (f) =>
        (await readFile(path.join(workspaceDir, f), "utf8").catch(() => ""))
          .replace(/@import\s+["']tailwindcss["'];?\s*/g, "")
          .trim(),
      ),
    ),
  ]);
  let twCss = "";
  try {
    const tw = await compileTailwind('@import "tailwindcss";', {
      base: corePkgDir,
      onDependency: () => undefined,
    });
    twCss = tw.build(extractTailwindCandidates(codeTexts));
  } catch {
    twCss = "";
  }
  await writeFile(
    path.join(outDir, "styles.css"),
    [twCss, ...cssParts].filter(Boolean).join("\n\n"),
    "utf8",
  );

  const appTokenCssFiles = new Map<string, string>();
  const uniqueAppIds = new Set(targets.map((t) => t.appId ?? "__default__"));
  for (const appKey of uniqueAppIds) {
    const appResolved =
      appKey === "__default__"
        ? resolvedDs
        : await resolveWorkspaceDesignSystem({
            workspaceDir,
            homeDir: options.homeDir,
            appId: appKey,
          }).catch(() => null);
    let tokensCss = "";
    if (appResolved && Object.keys(appResolved.snapshot.tokens).length > 0) {
      try {
        tokensCss = exportDtcgTokens(appResolved.snapshot.tokens as never, "css");
      } catch {
        tokensCss = "";
      }
    }
    const fileName = appKey === "__default__" ? "tokens.css" : `tokens-${sanitizeSlug(appKey)}.css`;
    await writeFile(path.join(outDir, fileName), tokensCss, "utf8");
    appTokenCssFiles.set(appKey, fileName);
  }

  // 4. Build standalone routes map & per-frame IIFE bundles
  const routes: Record<string, string> = {};
  for (const target of targets) {
    const slug = sanitizeSlug(target.id);
    routes[target.id] = `./${slug}.html`;
    routes[target.file] = `./${slug}.html`;
  }

  const packagesRootAbs = path.resolve(workspaceDir, "packages");
  const resolvePackageEntry = (subpath: string): string | null => {
    const clean = subpath.replace(/^\/+/, "");
    if (!clean) return null;
    const baseAbs = path.resolve(packagesRootAbs, clean);
    const rel = path.relative(packagesRootAbs, baseAbs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const candidates = [
      baseAbs,
      `${baseAbs}.tsx`,
      `${baseAbs}.ts`,
      `${baseAbs}.jsx`,
      `${baseAbs}.js`,
      path.join(baseAbs, "index.tsx"),
      path.join(baseAbs, "index.ts"),
      path.join(baseAbs, "index.jsx"),
      path.join(baseAbs, "index.js"),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  };

  const runtimePlugin: esbuild.Plugin = {
    name: "murasaki-offline-runtime",
    setup(build) {
      build.onResolve({ filter: /^@packages\// }, (args) => {
        const sub = args.path.slice("@packages/".length);
        const hit = resolvePackageEntry(sub);
        return hit ? { path: hit } : null;
      });
      build.onResolve({ filter: /^@ds\// }, (args) => {
        const sub = args.path.slice("@ds/".length);
        const slashIdx = sub.indexOf("/");
        if (slashIdx <= 0) {
          return null;
        }
        const sourceId = sub.slice(0, slashIdx);
        const compSubpath = sub.slice(slashIdx + 1);
        const local = resolvedDs?.localDesignSystems.find((l) => l.id === sourceId);
        if (local) {
          const localHit = resolveCodeReactFile(
            path.join(local.rootDir, "code", "react"),
            compSubpath,
          );
          if (localHit) return { path: localHit.absPath };
          return null;
        }
        const up = resolvedDs?.upstreams.find((u) => u.id === sourceId);
        if (up) {
          const hit = resolveCodeReactFile(path.join(up.rootDir, "code", "react"), compSubpath);
          if (hit) return { path: hit.absPath };
        }
        return null;
      });
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (runtimeExternals.has(args.path)) {
          return { path: args.path, namespace: "murasaki-rt" };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: "murasaki-rt" }, (args) => ({
        contents: `module.exports = window.__MURASAKI_RUNTIME__[${JSON.stringify(args.path)}];`,
        loader: "js",
      }));
    },
  };

  for (const target of targets) {
    const slug = sanitizeSlug(target.id);
    const absTarget = path.join(workspaceDir, target.file);
    if (!existsSync(absTarget)) continue;

    const entryPath = path.join(stagingDir, `${slug}.tsx`);
    const relImport = path.relative(stagingDir, absTarget).replace(/\\/g, "/");
    const importSpec = relImport.startsWith(".") ? relImport : `./${relImport}`;
    const entryCode = `import * as Mod from ${JSON.stringify(importSpec)};
import { mountDirect } from "@murasaki/runtime";
const exportName = ${JSON.stringify(target.exportName ?? null)};
const Target = exportName
  ? (exportName === "default" ? Mod.default : Mod[exportName])
  : (Mod.default || Object.values(Mod).find((v) => typeof v === "function"));
if (Target) {
  mountDirect(Target, {
    file: ${JSON.stringify(target.file)},
    mode: "standalone",
    props: ${JSON.stringify(target.props ?? {})},
  });
}
`;
    await writeFile(entryPath, entryCode, "utf8");

    try {
      await esbuild.build({
        entryPoints: [entryPath],
        outfile: path.join(outDir, "frames", `${slug}.js`),
        bundle: true,
        minify: true,
        format: "iife",
        platform: "browser",
        target: ["es2022"],
        jsx: "automatic",
        jsxImportSource: "react",
        plugins: [runtimePlugin],
        logLevel: "silent",
      });

      const tokenCssFile = appTokenCssFiles.get(target.appId ?? "__default__") ?? "tokens.css";
      const frameHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${target.title.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title>
    <link rel="stylesheet" href="../styles.css" />
    <link rel="stylesheet" href="../${tokenCssFile}" />
  </head>
  <body>
    <div id="root"></div>
    <script>window.__MURASAKI_ROUTES__ = ${JSON.stringify(routes)};</script>
    <script src="../runtime.js"></script>
    <script src="./${slug}.js"></script>
  </body>
</html>
`;
      await writeFile(path.join(outDir, "frames", `${slug}.html`), frameHtml, "utf8");
    } catch {
      // Per-frame fault isolation: skip broken frames without failing export
    }
  }

  // Root index.html redirecting to first exported frame
  const firstTarget = targets[0];
  if (firstTarget) {
    const firstSlug = sanitizeSlug(firstTarget.id);
    await writeFile(
      path.join(outDir, "index.html"),
      `<!doctype html><html><head><meta charset="UTF-8" /><meta http-equiv="refresh" content="0; url=./frames/${firstSlug}.html" /></head><body><a href="./frames/${firstSlug}.html">Open ${firstTarget.title}</a></body></html>\n`,
      "utf8",
    );
  }

  await rm(stagingDir, { recursive: true, force: true });

  const exportedFiles: string[] = [];
  async function walk(dir: string, prefix = ""): Promise<void> {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        await walk(path.join(dir, item.name), rel);
      } else {
        exportedFiles.push(rel);
      }
    }
  }
  await walk(outDir);

  return {
    distDir: outDir,
    routes,
    files: exportedFiles.sort(),
  };
}
