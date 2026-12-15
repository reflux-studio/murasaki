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
 * Compile a concise, deterministic, version-matched `llms.txt` index for a DesignSystem snapshot.
 * Consumed by ACP Coding Agents to stay 100% aligned with pinned tokens, components, DDRs, and @ui-sdk.
 */
export function compileDesignSystemLlmsTxt(snapshot: DesignSystemSnapshot): string {
  const version = snapshot.manifest.currentVersion ?? "draft";
  const lines: string[] = [
    `# ${snapshot.manifest.name} (${snapshot.manifest.id}@${version})`,
    "",
    `> ${snapshot.manifest.description || "Murasaki versioned Design System contract."}`,
    "",
    "## Runtime & Authoring Contract (ADR-0005)",
    "- Zero `node_modules` workspace: Murasaki serves Native ESM modules with pre-bundled React 19, `@ui-sdk/core`, all `@ui-sdk/react/*` subpaths, `lucide-react`, `@murasaki/runtime`, and Tailwind v4.",
    "- Prefer existing Product Components in `src/components/` before creating new ones.",
    "- For interactive widgets, import headless primitives from `@ui-sdk/react/<component>` (e.g. `@ui-sdk/react/button`, `@ui-sdk/react/dialog`, `@ui-sdk/react/drawer`, `@ui-sdk/react/input`, `@ui-sdk/react/field`, `@ui-sdk/react/radio-group`, `@ui-sdk/react/switch`, `@ui-sdk/react/tabs`).",
    "- For bespoke domain interactions, author framework-free behaviors in `src/primitives/*.ts` using `definePrimitive` from `@ui-sdk/core` and bind with `createParts` from `@ui-sdk/react/primitive`.",
    "- Author pages as `UI = f(props)` modules in `src/pages/*.tsx` and place multiple states directly in `murasaki.canvas.json` using `{ file, export?, props?, x, y, w, h }` — no `.scenes.tsx` glue files.",
    '- For cross-page navigation, use `useRouter()` or `<Link to="frame-id" />` from `@murasaki/runtime` (intercepted in Canvas mode, live-navigated in Present & Export modes).',
    "- Author replayable AI walkthroughs in `murasaki.flows.json` using `startFrameId` + `window.__MURASAKI_AGENT__` actions (`setOpen`, `setValue`, `press`, `navigate`).",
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

  // Perceptual Patterns summary
  if (snapshot.perceptual) {
    lines.push("## Perceptual Patterns");
    if (snapshot.perceptual.signaturePatterns.length > 0) {
      lines.push(`- Signature: ${snapshot.perceptual.signaturePatterns.join(" | ")}`);
    }
    if (snapshot.perceptual.antiPatterns.length > 0) {
      lines.push(`- Anti-Slop Bans: ${snapshot.perceptual.antiPatterns.join(" | ")}`);
    }
    if (snapshot.perceptual.colorRatio.length > 0) {
      lines.push(
        `- Color Ratio: ${snapshot.perceptual.colorRatio.map((c) => `${c.role} ${c.proportion}`).join(", ")}`,
      );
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

  // Semantic & component CSS tokens
  const flatTokens = flattenDtcgTokens(snapshot.tokens);
  const semanticAndComponent = Array.from(flatTokens.entries()).filter(
    ([k]) => k.startsWith("semantic.") || k.startsWith("component."),
  );
  lines.push("## Semantic & Component CSS Tokens (`src/styles/tokens.css`)");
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

  // Product Components
  lines.push("## Product Components");
  if (snapshot.components.length === 0) {
    lines.push("- (None registered yet)");
  } else {
    for (const comp of snapshot.components) {
      const propsSummary = (comp.props ?? [])
        .map((p) => `${p.name}: ${p.type}${p.default ? ` = ${p.default}` : ""}`)
        .join("; ");
      lines.push(`### ${comp.name} (\`id: ${comp.id}\`)`);
      lines.push(`- ${comp.description}`);
      if (propsSummary) lines.push(`- Props: ${propsSummary}`);
      if (comp.usage.whenToUse.length > 0) {
        lines.push(`- Use when: ${comp.usage.whenToUse.join(" | ")}`);
      }
      if (comp.usage.whenNotToUse.length > 0) {
        lines.push(`- Do not use when: ${comp.usage.whenNotToUse.join(" | ")}`);
      }
    }
  }
  lines.push("");

  // Patterns
  if (snapshot.patterns.length > 0) {
    lines.push("## Patterns");
    for (const pat of snapshot.patterns) {
      lines.push(
        `- **${pat.name}** (\`${pat.id}\`): ${pat.description} (components: ${pat.components.join(", ")})`,
      );
      if (pat.usage?.whenToUse.length) {
        lines.push(`  - Use when: ${pat.usage.whenToUse.join(" | ")}`);
      }
      if (pat.usage?.whenNotToUse.length) {
        lines.push(`  - Do not use when: ${pat.usage.whenNotToUse.join(" | ")}`);
      }
    }
    lines.push("");
  }

  // Exemplars
  if (snapshot.exemplars.length > 0) {
    lines.push("## Exemplars");
    for (const ex of snapshot.exemplars) {
      lines.push(
        `- **${ex.name}** (\`${ex.id}\`): ${ex.description} (patterns: ${ex.patterns.join(", ") || "none"})`,
      );
    }
    lines.push("");
  }

  // Motions
  if (snapshot.motions && snapshot.motions.length > 0) {
    lines.push("## Motion");
    for (const mot of snapshot.motions) {
      lines.push(
        `- **${mot.name}** (\`${mot.id}\`): ${mot.description}${mot.duration ? ` (${mot.duration})` : ""}`,
      );
    }
    lines.push("");
  }

  // Active DDRs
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
