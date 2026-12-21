import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import * as esbuild from "esbuild";

const nodeRequire = createRequire(import.meta.url);

export interface MurasakiEsmRuntimeBundle {
  versionHash: string;
  bundleDir: string;
  files: Map<string, string>;
  importMap: { imports: Record<string, string> };
  uiSdkWebCss: string;
  bridgeJs: string;
  externals: string[];
  uiSdkReactSubpaths: string[];
}

interface PackageJsonWithExports {
  version?: string;
  exports?: Record<string, string | { default?: string; import?: string }>;
}

let cachedMeta: {
  corePkgDir: string;
  runtimeSourcePath: string;
  boardSourcePath: string;
  bridgeSourcePath: string;
  uiSdkCorePkgDir: string;
  uiSdkReactSubpaths: string[];
  externals: string[];
  versionHash: string;
} | null = null;

let cachedEsmBundlePromise: Promise<MurasakiEsmRuntimeBundle> | null = null;

function sanitizeEntryKey(subpath: string): string {
  return subpath.replace(/[^a-zA-Z0-9_-]+/g, "--");
}

function resolveRuntimeMeta() {
  if (cachedMeta) {
    return cachedMeta;
  }

  const corePkgJsonPath = path.resolve(import.meta.dirname, "../../package.json");
  const corePkgDir = path.dirname(corePkgJsonPath);
  const runtimeSourcePath = path.join(corePkgDir, "runtime-src", "murasaki-runtime.tsx");
  const boardSourcePath = path.join(corePkgDir, "runtime-src", "ds-language-board.tsx");
  const bridgeSourcePath = path.join(corePkgDir, "runtime-src", "preview-bridge.ts");

  const uiSdkReactPkgPath = nodeRequire.resolve("@ui-sdk/react/package.json");
  const uiSdkReactPkg = nodeRequire(uiSdkReactPkgPath) as PackageJsonWithExports;

  const uiSdkCorePkgPath = nodeRequire.resolve("@ui-sdk/core/package.json");
  const uiSdkCorePkgDir = path.dirname(uiSdkCorePkgPath);
  const uiSdkCorePkg = nodeRequire(uiSdkCorePkgPath) as PackageJsonWithExports;

  const reactPkg = nodeRequire("react/package.json") as PackageJsonWithExports;
  const lucidePkg = nodeRequire("lucide-react/package.json") as PackageJsonWithExports;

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
    "lucide-react",
    "@murasaki/runtime",
  ];

  const hashSource = (filePath: string): string =>
    createHash("sha256").update(readFileSync(filePath, "utf8")).digest("hex").slice(0, 12);
  const bridgeHash = hashSource(bridgeSourcePath);
  const runtimeSourceHash = hashSource(runtimeSourcePath);
  const boardSourceHash = hashSource(boardSourcePath);

  cachedMeta = {
    corePkgDir,
    runtimeSourcePath,
    boardSourcePath,
    bridgeSourcePath,
    uiSdkCorePkgDir,
    uiSdkReactSubpaths,
    externals,
    versionHash: createHash("sha256")
      .update(
        JSON.stringify({
          format: "esm-v8",
          react: reactPkg.version ?? "19",
          uiSdkCore: uiSdkCorePkg.version ?? "0.1",
          uiSdkReact: uiSdkReactPkg.version ?? "0.1",
          lucide: lucidePkg.version ?? "1",
          subpaths: uiSdkReactSubpaths.length,
          bridgeHash,
          runtimeSourceHash,
          boardSourceHash,
          nodeEnv: "development",
          minify: false,
        }),
      )
      .digest("hex")
      .slice(0, 16),
  };
  return cachedMeta;
}

export function getMurasakiCorePackageDir(): string {
  return resolveRuntimeMeta().corePkgDir;
}

export function getMurasakiRuntimeExternals(): string[] {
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

function buildImportMap(uiSdkReactSubpaths: string[]): { imports: Record<string, string> } {
  const imports: Record<string, string> = {
    react: "/__murasaki/runtime/react.js",
    "react/jsx-runtime": "/__murasaki/runtime/react-jsx-runtime.js",
    "react/jsx-dev-runtime": "/__murasaki/runtime/react-jsx-dev-runtime.js",
    "react-dom": "/__murasaki/runtime/react-dom.js",
    "react-dom/client": "/__murasaki/runtime/react-dom-client.js",
    "@ui-sdk/core": "/__murasaki/runtime/ui-sdk-core.js",
    "lucide-react": "/__murasaki/runtime/lucide-react.js",
    "@murasaki/runtime": "/__murasaki/runtime/murasaki-runtime.js",
    "@murasaki/runtime/ds-language-board": "/__murasaki/runtime/ds-language-board.js",
  };
  for (const sub of uiSdkReactSubpaths) {
    imports[`@ui-sdk/react/${sub}`] =
      `/__murasaki/runtime/ui-sdk-react--${sanitizeEntryKey(sub)}.js`;
  }
  return { imports };
}

function createCjsReexportEntry(pkgName: string): string {
  const loaded = nodeRequire(pkgName) as Record<string, unknown>;
  const keys = Object.keys(loaded)
    .filter((k) => k !== "default" && k !== "__esModule" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k))
    .sort();
  return [
    `import mod from ${JSON.stringify(pkgName)};`,
    "export default mod;",
    ...keys.map((k) => `export const ${k} = mod[${JSON.stringify(k)}];`),
    "",
  ].join("\n");
}

async function buildPreviewBridgeJs(sourcePath: string, absWorkingDir: string): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [sourcePath],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    minify: false,
    write: false,
    absWorkingDir,
    logLevel: "silent",
  });
  return result.outputFiles[0]?.text ?? "";
}

async function readJsTree(dir: string, prefix = ""): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const items = await readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      for (const [k, v] of await readJsTree(full, rel)) {
        map.set(k, v);
      }
    } else if (item.isFile() && item.name.endsWith(".js")) {
      map.set(rel, await readFile(full, "utf8"));
    }
  }
  return map;
}

/**
 * Build (or load from disk cache) the shared-chunk Native ESM runtime bundle:
 * React 19 + ReactDOM 19 + @ui-sdk/core + all @ui-sdk/react/* + lucide-react + @murasaki/runtime.
 *
 * Uses `splitting: true` + `format: "esm"` so React is guaranteed to be a single shared chunk
 * across every module loaded by the browser via `<script type="importmap">`.
 */
export async function ensureMurasakiEsmRuntime(
  cacheRootDir?: string,
): Promise<MurasakiEsmRuntimeBundle> {
  const meta = resolveRuntimeMeta();
  const [runtimeSource, boardSource, bridgeSource] = await Promise.all([
    readFile(meta.runtimeSourcePath, "utf8"),
    readFile(meta.boardSourcePath, "utf8"),
    readFile(meta.bridgeSourcePath, "utf8"),
  ]);
  const sourceHash = createHash("sha256")
    .update(runtimeSource)
    .update(boardSource)
    .update(bridgeSource)
    .digest("hex")
    .slice(0, 12);
  const fullVersionHash = `${meta.versionHash}-${sourceHash}`;

  if (cachedEsmBundlePromise) {
    const existing = await cachedEsmBundlePromise;
    if (existing.versionHash === fullVersionHash) {
      return existing;
    }
    cachedEsmBundlePromise = null;
  }

  cachedEsmBundlePromise = (async () => {
    const baseCacheDir = cacheRootDir ?? path.join(meta.corePkgDir, ".murasaki-runtime-cache");
    const bundleDir = path.join(baseCacheDir, "esm-runtime", fullVersionHash);
    const readyMarker = path.join(bundleDir, ".ready.json");
    const uiSdkCssPath = path.join(bundleDir, "ui-sdk-web.css");
    const bridgeJsPath = path.join(bundleDir, "bridge.js");
    const importMap = buildImportMap(meta.uiSdkReactSubpaths);

    if (existsSync(readyMarker) && existsSync(uiSdkCssPath) && existsSync(bridgeJsPath)) {
      const [files, uiSdkWebCss, bridgeJs] = await Promise.all([
        readJsTree(bundleDir),
        readFile(uiSdkCssPath, "utf8"),
        readFile(bridgeJsPath, "utf8"),
      ]);
      return {
        versionHash: fullVersionHash,
        bundleDir,
        files,
        importMap,
        uiSdkWebCss,
        bridgeJs,
        externals: meta.externals,
        uiSdkReactSubpaths: meta.uiSdkReactSubpaths,
      };
    }

    const stagingDir = path.join(
      baseCacheDir,
      "esm-runtime",
      `.staging-${fullVersionHash}-${process.pid}`,
    );
    const entryDir = path.join(stagingDir, ".entries");
    const outDir = path.join(stagingDir, "out");
    await rm(stagingDir, { recursive: true, force: true });
    await mkdir(entryDir, { recursive: true });
    await mkdir(outDir, { recursive: true });

    const virtualEntries: Record<string, string> = {
      react: createCjsReexportEntry("react"),
      "react-jsx-runtime": createCjsReexportEntry("react/jsx-runtime"),
      "react-jsx-dev-runtime": createCjsReexportEntry("react/jsx-dev-runtime"),
      "react-dom": createCjsReexportEntry("react-dom"),
      "react-dom-client": createCjsReexportEntry("react-dom/client"),
      "ui-sdk-core": 'export * from "@ui-sdk/core";\n',
      "lucide-react": 'export * from "lucide-react";\n',
    };
    for (const sub of meta.uiSdkReactSubpaths) {
      virtualEntries[`ui-sdk-react--${sanitizeEntryKey(sub)}`] =
        `export * from "@ui-sdk/react/${sub}";\n`;
    }

    const entryPoints: Record<string, string> = {
      "murasaki-runtime": meta.runtimeSourcePath,
      "ds-language-board": meta.boardSourcePath,
    };
    await Promise.all(
      Object.entries(virtualEntries).map(async ([key, code]) => {
        const filePath = path.join(entryDir, `${key}.js`);
        await writeFile(filePath, code, "utf8");
        entryPoints[key] = filePath;
      }),
    );

    const nodePaths = Array.from(
      new Set([
        path.join(meta.corePkgDir, "node_modules"),
        path.resolve(meta.corePkgDir, "..", ".."),
        path.resolve(meta.uiSdkCorePkgDir, "..", ".."),
      ]),
    ).filter((p) => existsSync(p));

    await esbuild.build({
      entryPoints,
      outdir: outDir,
      bundle: true,
      splitting: true,
      format: "esm",
      platform: "browser",
      target: ["es2022"],
      minify: false,
      jsx: "automatic",
      jsxImportSource: "react",
      absWorkingDir: meta.corePkgDir,
      nodePaths,
      define: {
        "process.env.NODE_ENV": '"development"',
      },
      chunkNames: "chunks/[name]-[hash]",
      logLevel: "silent",
    });

    const uiSdkWebCss = await readUiSdkWebCss(meta.uiSdkCorePkgDir);
    const bridgeJs = await buildPreviewBridgeJs(meta.bridgeSourcePath, meta.corePkgDir);

    await mkdir(bundleDir, { recursive: true });
    const files = new Map<string, string>();

    async function collectOutFiles(dir: string, prefix = ""): Promise<void> {
      const items = await readdir(dir, { withFileTypes: true });
      for (const item of items) {
        const rel = prefix ? `${prefix}/${item.name}` : item.name;
        const srcFull = path.join(dir, item.name);
        if (item.isDirectory()) {
          await mkdir(path.join(bundleDir, rel), { recursive: true });
          await collectOutFiles(srcFull, rel);
        } else if (item.name.endsWith(".js")) {
          const content = await readFile(srcFull, "utf8");
          await writeFile(path.join(bundleDir, rel), content, "utf8");
          files.set(rel, content);
        }
      }
    }

    await collectOutFiles(outDir);
    await Promise.all([
      writeFile(uiSdkCssPath, uiSdkWebCss, "utf8"),
      writeFile(bridgeJsPath, bridgeJs, "utf8"),
      writeFile(
        readyMarker,
        JSON.stringify({ versionHash: fullVersionHash, builtAt: new Date().toISOString() }),
        "utf8",
      ),
    ]);
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);

    return {
      versionHash: fullVersionHash,
      bundleDir,
      files,
      importMap,
      uiSdkWebCss,
      bridgeJs,
      externals: meta.externals,
      uiSdkReactSubpaths: meta.uiSdkReactSubpaths,
    };
  })();

  try {
    return await cachedEsmBundlePromise;
  } catch (err) {
    cachedEsmBundlePromise = null;
    throw err;
  }
}
