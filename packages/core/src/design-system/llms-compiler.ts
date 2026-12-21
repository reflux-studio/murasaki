import { type DesignSystemSnapshot, flattenDtcgTokens } from "../schemas/design-system.js";

function toCssVarName(tokenPath: string): string {
  return `--${tokenPath
    .split(".")
    .map((segment) =>
      segment
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .replace(/[^a-zA-Z0-9-]/g, "-")
        .toLowerCase(),
    )
    .join("-")}`;
}

/**
 * Compile a concise, deterministic `llms.txt` index for a DesignSystem snapshot.
 */
export function compileDesignSystemLlmsTxt(snapshot: DesignSystemSnapshot): string {
  const lines: string[] = [
    `# ${snapshot.manifest.name} (${snapshot.manifest.id})`,
    "",
    `> ${snapshot.manifest.description || "Murasaki Design System contract."}`,
    "",
    "## Runtime & Authoring Contract",
    "- Zero `node_modules` workspace: Murasaki serves Native ESM modules with pre-bundled React 19, `@ui-sdk/core`, all `@ui-sdk/react/*` subpaths, `lucide-react`, `@murasaki/runtime`, and Tailwind v4.",
    "- Prefer existing registered assets before creating new ones.",
    "- For interactive widgets, import headless primitives from `@ui-sdk/react/<component>`.",
    "- Author pages as `UI = f(props)` modules in `apps/<appId>/src/pages/*.tsx` registered as frames in `canvas.json`.",
    '- For cross-page navigation, use `useRouter()` or `<Link to="frame-id" />` from `@murasaki/runtime`.',
    "- Author replayable AI walkthroughs in `flows.json` using `startFrameId` + `window.__MURASAKI_AGENT__` actions.",
    "",
    "## Foundation",
    `- Shell: ${snapshot.foundation.layoutFramework.shell} (${snapshot.foundation.layoutFramework.gridColumns} cols, density: ${snapshot.foundation.layoutFramework.density})`,
    `- Header pattern: ${snapshot.foundation.layoutFramework.headerPattern}`,
    `- Tone of voice: ${snapshot.foundation.toneOfVoice}`,
    ...snapshot.foundation.principles.map((p) =>
      typeof p === "string"
        ? `- Principle: ${p}`
        : `- Principle (P${p.priority} · ${p.title}): ${p.statement}`,
    ),
    "",
  ];

  if (snapshot.perceptual) {
    lines.push("## Perceptual Patterns");
    if (snapshot.perceptual.signaturePatterns.length > 0) {
      lines.push(`- Signature: ${snapshot.perceptual.signaturePatterns.join(" | ")}`);
    }
    if (snapshot.perceptual.antiPatterns.length > 0) {
      lines.push(`- Anti-Slop Bans: ${snapshot.perceptual.antiPatterns.join(" | ")}`);
    }
    if (snapshot.perceptual.iconography) {
      const ico = snapshot.perceptual.iconography;
      lines.push(
        `- Iconography: ${ico.library ?? "custom"}${ico.strokeWidth ? `, stroke ${ico.strokeWidth}` : ""}${ico.sizes.length ? `, sizes: ${ico.sizes.map((s) => s.size).join("/")}` : ""}`,
      );
    }
    if (snapshot.perceptual.focus) {
      lines.push(
        `- Focus: ${snapshot.perceptual.focus.ringWidth ?? "2px"} ring (${snapshot.perceptual.focus.colorToken ?? "accent"}), offset ${snapshot.perceptual.focus.offset ?? "2px"}`,
      );
    }
    if (snapshot.perceptual.motionFeel) {
      lines.push(`- Motion Feel: ${snapshot.perceptual.motionFeel}`);
    }
    lines.push("");
  }

  const flatTokens = flattenDtcgTokens(snapshot.tokens);
  const semanticAndComponent = Array.from(flatTokens.entries()).filter(
    ([k]) => k.startsWith("semantic.") || k.startsWith("component."),
  );
  lines.push("## Semantic & Component CSS Tokens");
  if (semanticAndComponent.length === 0) {
    lines.push("- (No semantic or component tokens defined yet)");
  } else {
    for (const [tokenPath, leaf] of semanticAndComponent) {
      lines.push(
        `- \`var(${toCssVarName(tokenPath)})\` (${leaf.$type}): \`${String(leaf.$value)}\``,
      );
    }
  }
  lines.push("");

  lines.push("## Design Assets");
  if (snapshot.assets.length === 0) {
    lines.push("- (None registered yet)");
  } else {
    for (const asset of snapshot.assets) {
      lines.push(`### ${asset.name} (\`${asset.collectionId}:${asset.id}\`)`);
      lines.push(`- ${asset.description}`);
      if (asset.props && asset.props.length > 0) {
        const propsSummary = asset.props
          .map((p) => `${p.name}: ${p.type}${p.default ? ` = ${p.default}` : ""}`)
          .join("; ");
        lines.push(`- Props: ${propsSummary}`);
      }
      if (asset.usage?.whenToUse.length) {
        lines.push(`- Use when: ${asset.usage.whenToUse.join(" | ")}`);
      }
      if (asset.usage?.whenNotToUse.length) {
        lines.push(`- Do not use when: ${asset.usage.whenNotToUse.join(" | ")}`);
      }
    }
  }
  lines.push("");

  const activeDdrs = snapshot.ddrs.filter((d) => d.status === "Accepted");
  lines.push("## Active Design Decision Records (DDR)");
  if (activeDdrs.length === 0) {
    lines.push("- (No accepted DDRs yet)");
  } else {
    for (const ddr of activeDdrs) {
      lines.push(`- **${ddr.id} · ${ddr.title}**: ${ddr.decision}`);
    }
  }
  lines.push("");

  return lines.join("\n");
}
