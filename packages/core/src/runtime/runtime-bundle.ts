import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import * as esbuild from "esbuild";
import { createPreviewBridgeScript } from "../workbench/source-resolver.js";

const nodeRequire = createRequire(import.meta.url);

export interface PalladioRuntimeBundle {
  versionHash: string;
  runtimeJs: string;
  uiSdkWebCss: string;
  externals: string[];
  uiSdkReactSubpaths: string[];
}

interface PackageJsonWithExports {
  version?: string;
  exports?: Record<string, string | { default?: string; import?: string }>;
}

let cachedMeta: {
  corePkgDir: string;
  uiSdkCorePkgDir: string;
  uiSdkReactPkgDir: string;
  uiSdkReactSubpaths: string[];
  externals: string[];
  versionHash: string;
} | null = null;

let cachedBundlePromise: Promise<PalladioRuntimeBundle> | null = null;

function resolveRuntimeMeta() {
  if (cachedMeta) {
    return cachedMeta;
  }

  const corePkgJsonPath = path.resolve(import.meta.dirname, "../../package.json");
  const corePkgDir = path.dirname(corePkgJsonPath);

  const uiSdkReactPkgPath = nodeRequire.resolve("@ui-sdk/react/package.json");
  const uiSdkReactPkgDir = path.dirname(uiSdkReactPkgPath);
  const uiSdkReactPkg = nodeRequire(uiSdkReactPkgPath) as PackageJsonWithExports;

  const uiSdkCorePkgPath = nodeRequire.resolve("@ui-sdk/core/package.json");
  const uiSdkCorePkgDir = path.dirname(uiSdkCorePkgPath);
  const uiSdkCorePkg = nodeRequire(uiSdkCorePkgPath) as PackageJsonWithExports;

  const reactPkg = nodeRequire("react/package.json") as PackageJsonWithExports;

  const uiSdkReactSubpaths = Object.keys(uiSdkReactPkg.exports ?? {})
    .filter((k) => k.startsWith("./") && k !== "./package.json")
    .map((k) => k.slice(2))
    .sort();

  const externals = [
    "react",
    "react/jsx-runtime",
    "react/jsx-dev-runtime",
    "react-dom",
    "react-dom/client",
    "@ui-sdk/core",
    ...uiSdkReactSubpaths.map((sub) => `@ui-sdk/react/${sub}`),
  ];

  const bridgeHash = createHash("sha256")
    .update(createPreviewBridgeScript())
    .digest("hex")
    .slice(0, 12);
  const versionHash = createHash("sha256")
    .update(
      JSON.stringify({
        react: reactPkg.version ?? "19",
        uiSdkCore: uiSdkCorePkg.version ?? "0.1",
        uiSdkReact: uiSdkReactPkg.version ?? "0.1",
        subpaths: uiSdkReactSubpaths.length,
        bridgeHash,
      }),
    )
    .digest("hex")
    .slice(0, 16);

  cachedMeta = {
    corePkgDir,
    uiSdkCorePkgDir,
    uiSdkReactPkgDir,
    uiSdkReactSubpaths,
    externals,
    versionHash,
  };
  return cachedMeta;
}

export function getPalladioCorePackageDir(): string {
  return resolveRuntimeMeta().corePkgDir;
}

export function getPalladioRuntimeExternals(): string[] {
  return resolveRuntimeMeta().externals;
}

export function getUiSdkReactSubpaths(): string[] {
  return resolveRuntimeMeta().uiSdkReactSubpaths;
}

async function readUiSdkWebCss(uiSdkCorePkgDir: string): Promise<string> {
  const pkgPath = path.join(uiSdkCorePkgDir, "package.json");
  const pkg = nodeRequire(pkgPath) as PackageJsonWithExports;
  const webCssExport = pkg.exports?.["./web.css"];
  const relTarget =
    typeof webCssExport === "string"
      ? webCssExport
      : (webCssExport?.default ?? webCssExport?.import ?? "./dist/web.css");
  const fullPath = path.join(uiSdkCorePkgDir, relTarget);
  if (!existsSync(fullPath)) {
    return "";
  }
  return readFile(fullPath, "utf8");
}

/**
 * Build (or load from disk/memory cache) the single self-contained Palladio browser runtime:
 * React 19 + ReactDOM 19 + @ui-sdk/core + all @ui-sdk/react/* primitives + createAgent() + Palladio Bridge.
 */
export async function ensurePalladioRuntimeBundle(
  cacheRootDir?: string,
): Promise<PalladioRuntimeBundle> {
  const meta = resolveRuntimeMeta();

  if (cachedBundlePromise) {
    return cachedBundlePromise;
  }

  cachedBundlePromise = (async () => {
    const diskCacheDir = cacheRootDir
      ? path.join(cacheRootDir, "runtime-bundle", meta.versionHash)
      : null;
    const diskJsPath = diskCacheDir ? path.join(diskCacheDir, "runtime.js") : null;
    const diskCssPath = diskCacheDir ? path.join(diskCacheDir, "ui-sdk-web.css") : null;

    if (diskJsPath && diskCssPath && existsSync(diskJsPath) && existsSync(diskCssPath)) {
      const [runtimeJs, uiSdkWebCss] = await Promise.all([
        readFile(diskJsPath, "utf8"),
        readFile(diskCssPath, "utf8"),
      ]);
      return {
        versionHash: meta.versionHash,
        runtimeJs,
        uiSdkWebCss,
        externals: meta.externals,
        uiSdkReactSubpaths: meta.uiSdkReactSubpaths,
      };
    }

    const entryLines = [
      'import * as React from "react";',
      'import * as ReactJsxRuntime from "react/jsx-runtime";',
      'import * as ReactDom from "react-dom";',
      'import * as ReactDomClient from "react-dom/client";',
      'import * as UiSdkCore from "@ui-sdk/core";',
      ...meta.uiSdkReactSubpaths.map(
        (sub, idx) => `import * as UiSdkReact_${idx} from "@ui-sdk/react/${sub}";`,
      ),
      "const modules = {",
      '  "react": React,',
      '  "react/jsx-runtime": ReactJsxRuntime,',
      '  "react/jsx-dev-runtime": ReactJsxRuntime,',
      '  "react-dom": ReactDom,',
      '  "react-dom/client": ReactDomClient,',
      '  "@ui-sdk/core": UiSdkCore,',
      ...meta.uiSdkReactSubpaths.map((sub, idx) => `  "@ui-sdk/react/${sub}": UiSdkReact_${idx},`),
      "};",
      "window.__PALLADIO_RUNTIME__ = modules;",
      'const agentMod = modules["@ui-sdk/react/agent"];',
      'if (agentMod && typeof agentMod.createAgent === "function" && !window.__PALLADIO_AGENT__) {',
      "  window.__PALLADIO_AGENT__ = agentMod.createAgent();",
      "}",
    ];

    const built = await esbuild.build({
      stdin: {
        contents: entryLines.join("\n"),
        resolveDir: meta.corePkgDir,
        loader: "js",
      },
      bundle: true,
      minify: true,
      format: "iife",
      platform: "browser",
      target: ["es2022"],
      define: {
        "process.env.NODE_ENV": '"production"',
      },
      write: false,
      logLevel: "silent",
    });

    const coreBundleCode = built.outputFiles[0]?.text ?? "";
    const bridgeCode = createPreviewBridgeScript();
    const runtimeJs = `${coreBundleCode}\n${bridgeCode}\n`;
    const uiSdkWebCss = await readUiSdkWebCss(meta.uiSdkCorePkgDir);

    if (diskCacheDir && diskJsPath && diskCssPath) {
      await mkdir(diskCacheDir, { recursive: true });
      await Promise.all([
        writeFile(diskJsPath, runtimeJs, "utf8"),
        writeFile(diskCssPath, uiSdkWebCss, "utf8"),
      ]);
    }

    return {
      versionHash: meta.versionHash,
      runtimeJs,
      uiSdkWebCss,
      externals: meta.externals,
      uiSdkReactSubpaths: meta.uiSdkReactSubpaths,
    };
  })();

  try {
    return await cachedBundlePromise;
  } catch (err) {
    cachedBundlePromise = null;
    throw err;
  }
}
