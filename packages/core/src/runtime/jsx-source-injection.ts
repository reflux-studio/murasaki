import { parse } from "@babel/parser";
import type { JSXAttribute, JSXOpeningElement } from "@babel/types";

const SKIPPED_AST_KEYS = new Set([
  "loc",
  "start",
  "end",
  "extra",
  "tokens",
  "comments",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "errors",
]);

const SOURCE_ATTR_NAME = "data-murasaki-source";

interface Insertion {
  offset: number;
  line: number;
  column: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function walkAst(node: unknown, visit: (node: JSXOpeningElement) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkAst(item, visit);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  if (node.type === "JSXOpeningElement") {
    visit(node as unknown as JSXOpeningElement);
  }
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_AST_KEYS.has(key)) continue;
    if (isRecord(value)) {
      walkAst(value, visit);
    }
  }
}

function isFragmentOpeningName(name: JSXOpeningElement["name"]): boolean {
  if (name.type === "JSXIdentifier") {
    return name.name === "Fragment";
  }
  if (name.type === "JSXMemberExpression") {
    return name.property.type === "JSXIdentifier" && name.property.name === "Fragment";
  }
  return false;
}

function hasSourceAttribute(attributes: JSXOpeningElement["attributes"]): boolean {
  return attributes.some(
    (attribute): attribute is JSXAttribute =>
      attribute.type === "JSXAttribute" &&
      attribute.name.type === "JSXIdentifier" &&
      attribute.name.name === SOURCE_ATTR_NAME,
  );
}

function resolveInsertionOffset(node: JSXOpeningElement): number | null {
  const withLegacyTypeParams = node as JSXOpeningElement & {
    typeArguments?: { end?: number | null } | null;
    typeParameters?: { end?: number | null } | null;
  };
  const offset =
    withLegacyTypeParams.typeArguments?.end ??
    withLegacyTypeParams.typeParameters?.end ??
    node.name.end;
  return typeof offset === "number" ? offset : null;
}

function offsetToLineColumn(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  const limit = Math.min(Math.max(0, offset), source.length);
  for (let index = 0; index < limit; index += 1) {
    if (source.charCodeAt(index) === 10) {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

/**
 * Inject `data-murasaki-source="<canonicalRel>:<line>:<col>"` attributes into JSX opening
 * elements in memory only. Never called by the static exporter or written back to disk.
 *
 * - Only `.tsx` / `.jsx` outside any `vendor/` directory are parsed.
 * - Fragment shorthands/members, `<Fragment>`, `*.Fragment`, namespaced tags and elements that
 *   already carry `data-murasaki-source` are skipped.
 * - Offsets are applied from largest to smallest so insertion never shifts subsequent positions.
 * - Mid-edit syntax errors return the original source untouched so the downstream esbuild
 *   transform emits a regular `SyntaxError` instead of crashing the AST phase.
 */
export function injectJsxSourceLocations(source: string, canonicalRel: string): string {
  const normalizedRel = canonicalRel.replace(/\\/g, "/");
  const lower = normalizedRel.toLowerCase();
  const isJsx = lower.endsWith(".tsx") || lower.endsWith(".jsx");
  if (!isJsx) return source;
  if (/(?:^|\/)vendor\//.test(lower)) return source;
  if (!source.includes("<")) return source;

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
    });
  } catch {
    // User is likely mid-edit with an unclosed JSX tag; let esbuild surface the SyntaxError.
    return source;
  }

  const insertions: Insertion[] = [];
  walkAst(ast.program, (node) => {
    if (node.type !== "JSXOpeningElement") return;
    if (node.name.type === "JSXNamespacedName") return;
    if (isFragmentOpeningName(node.name)) return;
    if (hasSourceAttribute(node.attributes)) return;
    const insertOffset = resolveInsertionOffset(node);
    if (insertOffset === null) return;
    const startOffset = typeof node.start === "number" ? node.start : insertOffset;
    const { line, column } = offsetToLineColumn(source, startOffset);
    insertions.push({ offset: insertOffset, line, column });
  });

  if (insertions.length === 0) return source;

  insertions.sort((a, b) => b.offset - a.offset);
  let result = source;
  for (const insertion of insertions) {
    const attribute = ` ${SOURCE_ATTR_NAME}="${normalizedRel}:${insertion.line}:${insertion.column}"`;
    result = result.slice(0, insertion.offset) + attribute + result.slice(insertion.offset);
  }
  return result;
}
