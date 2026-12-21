import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "@babel/parser";
import traverseModule, { type NodePath } from "@babel/traverse";
import type { JSXOpeningElement, ObjectExpression } from "@babel/types";
import postcss from "postcss";
import type { DesignSystemSnapshot } from "../schemas/design-system.js";

const traverse = (
  typeof traverseModule === "function"
    ? traverseModule
    : (traverseModule as unknown as { default: typeof traverseModule }).default
) as typeof traverseModule;

export interface StaticDiagnosticItem {
  file: string;
  line: number;
  element: string;
  rule: string;
  message: string;
}

export interface StaticWorkspaceAnalysis {
  syntaxErrors: StaticDiagnosticItem[];
  rawStyleHardcodes: StaticDiagnosticItem[];
  rawHtmlControls: StaticDiagnosticItem[];
  slopSignals: StaticDiagnosticItem[];
  reusedComponents: string[];
  reusedPatterns: string[];
  unregisteredComponents: string[];
}

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const RGB_COLOR_RE = /\brgba?\s*\(/i;
const RAW_PX_RE = /\b[1-9]\d*(?:\.\d+)?px\b/;

const PLACEHOLDER_COPY_RE =
  /\b(?:Lorem\s+ipsum|John\s+Doe|Jane\s+Doe|Sarah\s+Chen|Alex\s+Rivera|Acme\s+Corp)\b/i;
const PLACEHOLDER_IMG_RE = /(?:via\.placeholder\.com|placehold\.co|placeholder\.com)/i;
const CLICHE_GRADIENT_RE =
  /\b(?:from-(?:purple|violet|indigo)-\d+\s+to-(?:blue|purple|pink|indigo)-\d+|from-blue-\d+\s+to-purple-\d+)\b/i;

const DIMENSION_STYLE_KEYS = new Set([
  "padding",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "paddingInline",
  "paddingBlock",
  "margin",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "marginInline",
  "marginBlock",
  "gap",
  "rowGap",
  "columnGap",
  "borderRadius",
]);

const CSS_DIMENSION_PROPS = new Set([
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "gap",
  "border-radius",
]);

const BUILTIN_NON_DS_COMPONENTS = new Set([
  "Fragment",
  "Suspense",
  "StrictMode",
  "Link",
  "Router",
  "Outlet",
  "ErrorBoundary",
]);

function toPascalName(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function getJsxTagName(opening: JSXOpeningElement): string {
  if (opening.name.type === "JSXIdentifier") {
    return opening.name.name;
  }
  if (opening.name.type === "JSXMemberExpression") {
    return opening.name.property.name;
  }
  return "unknown";
}

function getStringLiteralAttr(opening: JSXOpeningElement, attrName: string): string | undefined {
  for (const attr of opening.attributes) {
    if (
      attr.type === "JSXAttribute" &&
      attr.name.type === "JSXIdentifier" &&
      attr.name.name === attrName &&
      attr.value?.type === "StringLiteral"
    ) {
      return attr.value.value;
    }
  }
  return undefined;
}

function inspectInlineStyleObject(
  file: string,
  elementName: string,
  obj: ObjectExpression,
  rawStyleHardcodes: StaticDiagnosticItem[],
): void {
  for (const prop of obj.properties) {
    if (prop.type !== "ObjectProperty") continue;
    const keyName =
      prop.key.type === "Identifier"
        ? prop.key.name
        : prop.key.type === "StringLiteral"
          ? prop.key.value
          : null;
    if (!keyName) continue;

    const line = prop.loc?.start.line ?? obj.loc?.start.line ?? 1;
    if (prop.value.type === "StringLiteral") {
      const val = prop.value.value;
      if (!val.includes("var(--")) {
        if (HEX_COLOR_RE.test(val) || RGB_COLOR_RE.test(val)) {
          rawStyleHardcodes.push({
            file,
            line,
            element: elementName,
            rule: "no-raw-color",
            message: `Hardcoded color "${val}" in inline style "${keyName}".`,
          });
        } else if (DIMENSION_STYLE_KEYS.has(keyName) && RAW_PX_RE.test(val)) {
          rawStyleHardcodes.push({
            file,
            line,
            element: elementName,
            rule: "no-raw-dimension",
            message: `Hardcoded pixel dimension "${val}" in inline style "${keyName}".`,
          });
        }
      }
    } else if (
      prop.value.type === "NumericLiteral" &&
      DIMENSION_STYLE_KEYS.has(keyName) &&
      prop.value.value > 0
    ) {
      rawStyleHardcodes.push({
        file,
        line,
        element: elementName,
        rule: "no-raw-dimension",
        message: `Hardcoded numeric dimension "${prop.value.value}" in inline style "${keyName}".`,
      });
    }
  }
}

export function analyzeTsxSource(
  relPath: string,
  source: string,
  designSystem: DesignSystemSnapshot,
): StaticWorkspaceAnalysis {
  const syntaxErrors: StaticDiagnosticItem[] = [];
  const rawStyleHardcodes: StaticDiagnosticItem[] = [];
  const rawHtmlControls: StaticDiagnosticItem[] = [];
  const slopSignals: StaticDiagnosticItem[] = [];
  const usedComponentIds = new Set<string>();
  const usedPatternIds = new Set<string>();
  const unregisteredComponents = new Set<string>();

  const components = designSystem.assets.filter((a) => a.collectionId === "components");
  const componentByTag = new Map<string, string>();
  for (const comp of components) {
    componentByTag.set(toPascalName(comp.id), comp.id);
    componentByTag.set(comp.name, comp.id);
  }
  const knownPatternIds = new Set(
    designSystem.assets.filter((a) => a.collectionId === "patterns").map((p) => p.id),
  );
  const hasRegisteredButton = components.some((c) => c.id === "button");
  const isPageFile = /^apps\/[^/]+\/src\/pages\//.test(relPath);

  // Collect icon / library imports so we don't flag Lucide icons or @ui-sdk primitives as unregistered custom components
  const externalNonDsImports = new Set<string>();

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    syntaxErrors.push({
      file: relPath,
      line: 1,
      element: relPath,
      rule: "valid-syntax",
      message: `Syntax/parse error in "${relPath}": ${message}`,
    });
    return {
      syntaxErrors,
      rawStyleHardcodes,
      rawHtmlControls,
      slopSignals,
      reusedComponents: [],
      reusedPatterns: [],
      unregisteredComponents: [],
    };
  }

  for (const patternId of knownPatternIds) {
    if (source.includes(patternId)) {
      usedPatternIds.add(patternId);
    }
  }

  // Line-based slop signal scan (placeholder names, placeholder image URLs, cliché gradients)
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? "";
    const lineNum = i + 1;
    const copyMatch = PLACEHOLDER_COPY_RE.exec(lineText);
    if (copyMatch) {
      slopSignals.push({
        file: relPath,
        line: lineNum,
        element: copyMatch[0],
        rule: "no-placeholder-copy",
        message: `Generic placeholder copy "${copyMatch[0]}" detected; use domain-authentic content.`,
      });
    }
    const imgMatch = PLACEHOLDER_IMG_RE.exec(lineText);
    if (imgMatch) {
      slopSignals.push({
        file: relPath,
        line: lineNum,
        element: imgMatch[0],
        rule: "no-placeholder-image",
        message: `Placeholder image host "${imgMatch[0]}" detected.`,
      });
    }
    const gradMatch = CLICHE_GRADIENT_RE.exec(lineText);
    if (gradMatch) {
      slopSignals.push({
        file: relPath,
        line: lineNum,
        element: gradMatch[0],
        rule: "cliche-ai-gradient",
        message: `Generic AI purple/blue gradient "${gradMatch[0]}" detected.`,
      });
    }
  }

  traverse(ast, {
    ImportDeclaration(nodePath) {
      const mod = nodePath.node.source.value;
      if (
        mod === "lucide-react" ||
        mod.startsWith("@ui-sdk/") ||
        mod === "@murasaki/runtime" ||
        mod === "react"
      ) {
        for (const spec of nodePath.node.specifiers) {
          externalNonDsImports.add(spec.local.name);
        }
      }
    },
    JSXOpeningElement(nodePath: NodePath<JSXOpeningElement>) {
      const tagName = getJsxTagName(nodePath.node);
      const line = nodePath.node.loc?.start.line ?? 1;

      const matchedCompId = componentByTag.get(tagName);
      if (matchedCompId) {
        usedComponentIds.add(matchedCompId);
      } else if (
        isPageFile &&
        /^[A-Z][A-Za-z0-9]*$/.test(tagName) &&
        !BUILTIN_NON_DS_COMPONENTS.has(tagName) &&
        !externalNonDsImports.has(tagName)
      ) {
        unregisteredComponents.add(tagName);
      }

      const dataComp = getStringLiteralAttr(nodePath.node, "data-murasaki-component");
      if (dataComp && components.some((c) => c.id === dataComp)) {
        usedComponentIds.add(dataComp);
      }

      const dataPattern = getStringLiteralAttr(nodePath.node, "data-murasaki-pattern");
      if (dataPattern && knownPatternIds.has(dataPattern)) {
        usedPatternIds.add(dataPattern);
      }

      if (isPageFile && tagName === "button" && hasRegisteredButton) {
        rawHtmlControls.push({
          file: relPath,
          line,
          element: "<button>",
          rule: "use-registered-button",
          message: 'Raw HTML "<button>" used inside a page while a registered Button exists.',
        });
      }

      if (tagName === "img") {
        const src = getStringLiteralAttr(nodePath.node, "src");
        if (src !== undefined && src.trim() === "") {
          slopSignals.push({
            file: relPath,
            line,
            element: '<img src="">',
            rule: "empty-image-src",
            message: 'Empty image src="" detected.',
          });
        }
      }

      for (const attr of nodePath.node.attributes) {
        if (
          attr.type === "JSXAttribute" &&
          attr.name.type === "JSXIdentifier" &&
          attr.name.name === "style" &&
          attr.value?.type === "JSXExpressionContainer" &&
          attr.value.expression.type === "ObjectExpression"
        ) {
          inspectInlineStyleObject(
            relPath,
            `<${tagName}>`,
            attr.value.expression,
            rawStyleHardcodes,
          );
        }
      }
    },
  });

  return {
    syntaxErrors,
    rawStyleHardcodes,
    rawHtmlControls,
    slopSignals,
    reusedComponents: [...usedComponentIds].sort(),
    reusedPatterns: [...usedPatternIds].sort(),
    unregisteredComponents: [...unregisteredComponents].sort(),
  };
}

export function analyzeCssSource(
  relPath: string,
  source: string,
): { syntaxErrors: StaticDiagnosticItem[]; rawStyleHardcodes: StaticDiagnosticItem[] } {
  const syntaxErrors: StaticDiagnosticItem[] = [];
  const rawStyleHardcodes: StaticDiagnosticItem[] = [];
  let root: postcss.Root;
  try {
    root = postcss.parse(source, { from: relPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    syntaxErrors.push({
      file: relPath,
      line: 1,
      element: relPath,
      rule: "valid-css",
      message: `CSS parse error in "${relPath}": ${message}`,
    });
    return { syntaxErrors, rawStyleHardcodes };
  }

  root.walkDecls((decl) => {
    const line = decl.source?.start?.line ?? 1;
    if (decl.value.includes("var(--")) return;
    if (HEX_COLOR_RE.test(decl.value) || RGB_COLOR_RE.test(decl.value)) {
      rawStyleHardcodes.push({
        file: relPath,
        line,
        element: `${decl.prop}: ${decl.value}`,
        rule: "no-raw-color",
        message: `Hardcoded color "${decl.value}" in CSS property "${decl.prop}".`,
      });
    } else if (CSS_DIMENSION_PROPS.has(decl.prop.toLowerCase()) && RAW_PX_RE.test(decl.value)) {
      rawStyleHardcodes.push({
        file: relPath,
        line,
        element: `${decl.prop}: ${decl.value}`,
        rule: "no-raw-dimension",
        message: `Hardcoded pixel dimension "${decl.value}" in CSS property "${decl.prop}".`,
      });
    }
  });

  return { syntaxErrors, rawStyleHardcodes };
}

export async function collectWorkspaceSourceFiles(
  rootDir: string,
  subDir = "src",
): Promise<Array<{ relPath: string; content: string }>> {
  const startDir = path.join(rootDir, subDir);
  if (!existsSync(startDir)) {
    return [];
  }
  const results: Array<{ relPath: string; content: string }> = [];

  async function walk(currentRel: string): Promise<void> {
    const abs = path.join(rootDir, currentRel);
    const entries = await readdir(abs, { withFileTypes: true });
    for (const entry of entries) {
      const nextRel = `${currentRel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        await walk(nextRel);
      } else if (
        nextRel.endsWith(".tsx") ||
        nextRel.endsWith(".jsx") ||
        nextRel.endsWith(".ts") ||
        nextRel.endsWith(".js") ||
        nextRel.endsWith(".css")
      ) {
        results.push({
          relPath: nextRel,
          content: await readFile(path.join(rootDir, nextRel), "utf8"),
        });
      }
    }
  }

  await walk(subDir);
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}
