import path from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type {
  Ddr,
  DesignSystemManifest,
  DtcgTokenGroup,
  Exemplar,
  Foundation,
  Pattern,
  ProductComponent,
} from "../schemas/design-system.js";

export interface InitStarterInput {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export function createStarterManifest(input: InitStarterInput): DesignSystemManifest {
  return {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt: input.createdAt,
    currentVersion: null,
    releases: [],
  };
}

export function createStarterFoundation(): Foundation {
  return {
    principles: [
      "Clarity over decoration: surface hierarchy through spacing and typography before adding borders or shadows.",
      "Predictable B-end semantics: identical visual affordances must preserve consistent interaction contracts across all pages.",
    ],
    productGoals: [
      "Maintain cross-page visual and structural continuity from page 1 to page 30+.",
      "Keep design contracts and pure-UI component semantics aligned with production engineering.",
    ],
    toneOfVoice: "Concise, factual, action-oriented UI copy without filler.",
    layoutFramework: {
      shell: "sidebar-top-header",
      gridColumns: 12,
      density: "comfortable",
      headerPattern: "page-title-breadcrumb-primary-actions",
    },
  };
}

export function createStarterPrinciplesMarkdown(name: string): string {
  return [
    `# ${name} — Foundation Principles`,
    "",
    "1. **Clarity over decoration**: prefer typography and spacing hierarchy over heavy borders.",
    "2. **Predictable semantics**: buttons trigger actions, links navigate, segmented controls switch mutually exclusive views.",
    "3. **Consistent shell**: keep the sidebar + top header shell and comfortable B-end density uniform across every page.",
    "",
  ].join("\n");
}

export function createStarterTokens(): DtcgTokenGroup {
  return {
    primitive: {
      color: {
        slate50: { $type: "color", $value: "#f8fafc" },
        slate900: { $type: "color", $value: "#0f172a" },
        slate200: { $type: "color", $value: "#e2e8f0" },
        blue600: { $type: "color", $value: "#2563eb" },
        blue700: { $type: "color", $value: "#1d4ed8" },
        white: { $type: "color", $value: "#ffffff" },
      },
      space: {
        1: { $type: "dimension", $value: "4px" },
        2: { $type: "dimension", $value: "8px" },
        4: { $type: "dimension", $value: "16px" },
        6: { $type: "dimension", $value: "24px" },
      },
      radius: {
        md: { $type: "borderRadius", $value: "6px" },
      },
    },
    semantic: {
      bg: {
        canvas: { $type: "color", $value: "{primitive.color.slate50}" },
        surface: { $type: "color", $value: "{primitive.color.white}" },
      },
      text: {
        primary: { $type: "color", $value: "{primitive.color.slate900}" },
        onAccent: { $type: "color", $value: "{primitive.color.white}" },
      },
      border: {
        default: { $type: "color", $value: "{primitive.color.slate200}" },
      },
      accent: {
        primary: { $type: "color", $value: "{primitive.color.blue600}" },
        primaryHover: { $type: "color", $value: "{primitive.color.blue700}" },
      },
    },
    component: {
      button: {
        radius: { $type: "borderRadius", $value: "{primitive.radius.md}" },
        paddingX: { $type: "dimension", $value: "{primitive.space.4}" },
        paddingY: { $type: "dimension", $value: "{primitive.space.2}" },
      },
    },
  };
}

export function createStarterButtonComponent(): ProductComponent {
  return {
    id: "button",
    name: "Button",
    description: "Primary interactive trigger for mutations, confirmations, and dialog actions.",
    entry: {
      file: "code/react/Button.tsx",
      export: "Button",
    },
    variants: {
      variant: {
        values: ["primary", "secondary", "ghost", "destructive"],
        default: "primary",
      },
      size: {
        values: ["sm", "md", "lg"],
        default: "md",
      },
      iconPosition: {
        values: ["none", "start", "end"],
        default: "start",
      },
    },
    usage: {
      whenToUse: [
        "Triggering a form submission, record mutation, or opening a creation/edit workflow.",
        "Confirming or cancelling an explicit user decision inside a dialog or drawer footer.",
      ],
      avoid: [
        "Pure route navigation without state mutation.",
        "Simulating mutually exclusive tab or view-mode switches.",
      ],
      instead: [
        {
          scenario: "Navigating to another page or external URL",
          use: "Use a dedicated navigation link component.",
        },
        {
          scenario: "Switching between mutually exclusive view modes or filters",
          use: "Use a segmented control or radio group component.",
        },
      ],
    },
  };
}

export function createStarterButtonTsx(): string {
  return `import { Button as UiButton } from "@ui-sdk/react/button";
import { ArrowRight, Sparkles } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "destructive";
  size?: "sm" | "md" | "lg";
  iconPosition?: "none" | "start" | "end";
  children?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  iconPosition = "none",
  className = "",
  style,
  children = "Button",
  ...rest
}: ButtonProps) {
  const isPrimary = variant === "primary";
  const isGhost = variant === "ghost";
  const isDestructive = variant === "destructive";
  const sizeStyles =
    size === "sm"
      ? {
          padding: "var(--primitive-space-1) var(--primitive-space-2)",
          fontSize: "12px",
          height: "30px",
        }
      : size === "lg"
        ? {
            padding: "10px 20px",
            fontSize: "15px",
            height: "44px",
          }
        : {
            padding: "var(--component-button-padding-y) var(--component-button-padding-x)",
            fontSize: "14px",
            height: "36px",
          };
  const iconSizeClass = size === "sm" ? "w-3.5 h-3.5" : size === "lg" ? "w-4 h-4" : "w-3.5 h-3.5";

  return (
    <UiButton
      data-palladio-component="button"
      data-variant={variant}
      data-size={size}
      data-icon-position={iconPosition}
      className={\`inline-flex items-center justify-center gap-1.5 font-medium transition-opacity hover:opacity-90 cursor-pointer \${className}\`}
      style={{
        borderRadius: "var(--component-button-radius)",
        ...sizeStyles,
        border: isGhost
          ? "1px solid transparent"
          : isDestructive
            ? "1px solid #dc2626"
            : isPrimary
              ? "1px solid var(--semantic-accent-primary)"
              : "1px solid var(--semantic-border-default)",
        background: isPrimary
          ? "var(--semantic-accent-primary)"
          : isDestructive
            ? "#dc2626"
            : isGhost
              ? "transparent"
              : "var(--semantic-bg-surface)",
        color:
          isPrimary || isDestructive
            ? "var(--semantic-text-on-accent)"
            : "var(--semantic-text-primary)",
        ...style,
      }}
      {...rest}
    >
      {iconPosition === "start" && <Sparkles className={iconSizeClass} aria-hidden="true" />}
      <span>{children}</span>
      {iconPosition === "end" && <ArrowRight className={iconSizeClass} aria-hidden="true" />}
    </UiButton>
  );
}
`;
}

/**
 * Write the initial five-layer DesignSystem starter files into a fresh sandbox directory.
 */
export async function writeStarterDesignSystem(
  sandboxDir: string,
  input: InitStarterInput,
): Promise<void> {
  const manifest = createStarterManifest(input);
  const foundation = createStarterFoundation();
  const principlesMd = createStarterPrinciplesMarkdown(input.name);
  const tokens = createStarterTokens();
  const starterButton = createStarterButtonComponent();
  const emptyPatterns: { patterns: Pattern[] } = { patterns: [] };
  const emptyExemplars: { exemplars: Exemplar[] } = { exemplars: [] };
  const emptyDdrs: { ddrs: Ddr[] } = { ddrs: [] };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "palladio.ds.json"), manifest),
    writeJsonAtomic(path.join(sandboxDir, "foundation", "foundation.json"), foundation),
    writeFileAtomic(path.join(sandboxDir, "foundation", "principles.md"), principlesMd),
    writeJsonAtomic(path.join(sandboxDir, "tokens", "tokens.dtcg.json"), tokens),
    writeJsonAtomic(path.join(sandboxDir, "components", "button.component.json"), starterButton),
    writeFileAtomic(path.join(sandboxDir, "code", "react", "Button.tsx"), createStarterButtonTsx()),
    writeJsonAtomic(path.join(sandboxDir, "patterns", "index.json"), emptyPatterns),
    writeJsonAtomic(path.join(sandboxDir, "exemplars", "index.json"), emptyExemplars),
    writeJsonAtomic(path.join(sandboxDir, "ddr", "index.json"), emptyDdrs),
  ]);
}
