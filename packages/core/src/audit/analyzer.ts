import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "@babel/parser";
import traverseModule, { type NodePath } from "@babel/traverse";
import type { JSXOpeningElement, ObjectExpression } from "@babel/types";
import postcss from "postcss";
import type { DesignSystemSnapshot } from "../schemas/design-system.js";
import type { ExceptionRecord } from "../schemas/project.js";

const traverse = (
  typeof traverseModule === "function"
    ? traverseModule
    : (traverseModule as unknown as { default: typeof traverseModule }).default
) as typeof traverseModule;

export type AuditIssueCategory =
  | "build"
  | "token-drift"
  | "unregistered-component"
  | "semantic-advisory";

export interface AuditIssue {
  id: string;
  file: string;
  line: number;
  element: string;
  category: AuditIssueCategory;
  targetRule: string;
  message: string;
  blocking: boolean;
}

export interface FileAnalysisResult {
  usedComponentIds: string[];
  usedPatternIds: string[];
  issues: AuditIssue[];
}

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const RGB_COLOR_RE = /\brgba?\s*\(/i;
const RAW_PX_RE = /\b[1-9]\d*(?:\.\d+)?px\b/;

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
  issues: AuditIssue[],
): void {
  for (const prop of obj.properties) {
    if (prop.type !== "ObjectProperty") {
      continue;
    }
    const keyName =
      prop.key.type === "Identifier"
        ? prop.key.name
        : prop.key.type === "StringLiteral"
          ? prop.key.value
          : null;
    if (!keyName) {
      continue;
    }

    const line = prop.loc?.start.line ?? obj.loc?.start.line ?? 1;
    if (prop.value.type === "StringLiteral") {
      const val = prop.value.value;
      if (!val.includes("var(--")) {
        if (HEX_COLOR_RE.test(val) || RGB_COLOR_RE.test(val)) {
          issues.push({
            id: `${file}:${line}:no-raw-color`,
            file,
            line,
            element: elementName,
            category: "token-drift",
            targetRule: "no-raw-color",
            message: `Hardcoded color "${val}" in inline style "${keyName}"; use a DesignSystem semantic token variable.`,
            blocking: true,
          });
        } else if (DIMENSION_STYLE_KEYS.has(keyName) && RAW_PX_RE.test(val)) {
          issues.push({
            id: `${file}:${line}:no-raw-dimension`,
            file,
            line,
            element: elementName,
            category: "token-drift",
            targetRule: "no-raw-dimension",
            message: `Hardcoded pixel dimension "${val}" in inline style "${keyName}"; use a DesignSystem spacing/radius token variable.`,
            blocking: true,
          });
        }
      }
    } else if (
      prop.value.type === "NumericLiteral" &&
      DIMENSION_STYLE_KEYS.has(keyName) &&
      prop.value.value > 0
    ) {
      issues.push({
        id: `${file}:${line}:no-raw-dimension`,
        file,
        line,
        element: elementName,
        category: "token-drift",
        targetRule: "no-raw-dimension",
        message: `Hardcoded numeric dimension "${prop.value.value}" in inline style "${keyName}"; use a DesignSystem spacing/radius token variable.`,
        blocking: true,
      });
    }
  }
}

export function analyzeTsxFile(
  relPath: string,
  source: string,
  designSystem: DesignSystemSnapshot,
): FileAnalysisResult {
  const issues: AuditIssue[] = [];
  const usedComponentIds = new Set<string>();
  const usedPatternIds = new Set<string>();

  const componentByTag = new Map<string, string>();
  for (const comp of designSystem.components) {
    componentByTag.set(toPascalName(comp.id), comp.id);
    componentByTag.set(comp.name, comp.id);
  }
  const knownPatternIds = new Set(designSystem.patterns.map((p) => p.id));
  const hasRegisteredButton = designSystem.components.some((c) => c.id === "button");
  const isPageFile = relPath.startsWith("src/pages/");

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({
      id: `${relPath}:1:syntax`,
      file: relPath,
      line: 1,
      element: relPath,
      category: "build",
      targetRule: "valid-syntax",
      message: `Syntax/parse error in "${relPath}": ${message}`,
      blocking: true,
    });
    return { usedComponentIds: [], usedPatternIds: [], issues };
  }

  for (const patternId of knownPatternIds) {
    if (source.includes(patternId)) {
      usedPatternIds.add(patternId);
    }
  }

  traverse(ast, {
    JSXOpeningElement(nodePath: NodePath<JSXOpeningElement>) {
      const tagName = getJsxTagName(nodePath.node);
      const line = nodePath.node.loc?.start.line ?? 1;

      const matchedCompId = componentByTag.get(tagName);
      if (matchedCompId) {
        usedComponentIds.add(matchedCompId);
      }

      const dataComp = getStringLiteralAttr(nodePath.node, "data-palladio-component");
      if (dataComp && designSystem.components.some((c) => c.id === dataComp)) {
        usedComponentIds.add(dataComp);
      }

      const dataPattern = getStringLiteralAttr(nodePath.node, "data-palladio-pattern");
      if (dataPattern && knownPatternIds.has(dataPattern)) {
        usedPatternIds.add(dataPattern);
      }

      if (isPageFile && tagName === "button" && hasRegisteredButton) {
        issues.push({
          id: `${relPath}:${line}:use-product-button`,
          file: relPath,
          line,
          element: "<button>",
          category: "unregistered-component",
          targetRule: "use-product-button",
          message:
            'Raw HTML "<button>" used inside a page; prefer the registered "Button" Product Component.',
          blocking: true,
        });
      }

      // Non-blocking advisory for soft semantic boundary (e.g. Button variant="link" vs Link)
      if (tagName === "Button") {
        const variant = getStringLiteralAttr(nodePath.node, "variant");
        if (variant === "link") {
          issues.push({
            id: `${relPath}:${line}:advisory-button-link`,
            file: relPath,
            line,
            element: '<Button variant="link">',
            category: "semantic-advisory",
            targetRule: "button-vs-link-semantics",
            message:
              'Advisory: verify whether `<Button variant="link">` triggers an action or navigates (use a link for pure navigation).',
            blocking: false,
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
          inspectInlineStyleObject(relPath, `<${tagName}>`, attr.value.expression, issues);
        }
      }
    },
  });

  return {
    usedComponentIds: [...usedComponentIds].sort(),
    usedPatternIds: [...usedPatternIds].sort(),
    issues,
  };
}

export function analyzeCssFile(relPath: string, source: string): AuditIssue[] {
  const issues: AuditIssue[] = [];
  let root: postcss.Root;
  try {
    root = postcss.parse(source, { from: relPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({
      id: `${relPath}:1:css-syntax`,
      file: relPath,
      line: 1,
      element: relPath,
      category: "build",
      targetRule: "valid-css",
      message: `CSS parse error in "${relPath}": ${message}`,
      blocking: true,
    });
    return issues;
  }

  root.walkDecls((decl) => {
    const line = decl.source?.start?.line ?? 1;
    if (decl.value.includes("var(--")) {
      return;
    }
    if (HEX_COLOR_RE.test(decl.value) || RGB_COLOR_RE.test(decl.value)) {
      issues.push({
        id: `${relPath}:${line}:no-raw-color`,
        file: relPath,
        line,
        element: `${decl.prop}: ${decl.value}`,
        category: "token-drift",
        targetRule: "no-raw-color",
        message: `Hardcoded color "${decl.value}" in CSS property "${decl.prop}"; use a DesignSystem token CSS variable.`,
        blocking: true,
      });
    } else if (CSS_DIMENSION_PROPS.has(decl.prop.toLowerCase()) && RAW_PX_RE.test(decl.value)) {
      issues.push({
        id: `${relPath}:${line}:no-raw-dimension`,
        file: relPath,
        line,
        element: `${decl.prop}: ${decl.value}`,
        category: "token-drift",
        targetRule: "no-raw-dimension",
        message: `Hardcoded pixel dimension "${decl.value}" in CSS property "${decl.prop}"; use a DesignSystem token CSS variable.`,
        blocking: true,
      });
    }
  });

  return issues;
}

export async function collectSourceFiles(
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
        if (entry.name === "node_modules" || entry.name === "dist") {
          continue;
        }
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

export function isIssueExempted(issue: AuditIssue, exceptions: ExceptionRecord[]): boolean {
  return exceptions.some(
    (ex) =>
      ex.page === issue.file &&
      ex.category === issue.category &&
      ex.targetRule === issue.targetRule &&
      (ex.element === "*" || ex.element === issue.element),
  );
}
