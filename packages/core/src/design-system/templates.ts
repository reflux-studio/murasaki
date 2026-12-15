import path from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type {
  Ddr,
  DesignSystemManifest,
  DtcgTokenGroup,
  Exemplar,
  ExperimentNote,
  Foundation,
  GlossaryTerm,
  Pattern,
  PerceptualPatterns,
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
      {
        id: "clarity-first",
        title: "清晰优先于装饰",
        statement: "优先通过字阶、留白与对齐建立视觉层次，避免多余的边框、阴影与装饰渐变。",
        priority: 1,
        example: "卡片与数据区优先用留白和微弱底色区分，而非层层嵌套描边。",
      },
      {
        id: "predictable-semantics",
        title: "一致的交互语义",
        statement: "相同视觉形态在不同页面必须传达一致的交互预期：按钮触发动作，链接负责导航。",
        priority: 2,
      },
    ],
    productGoals: [
      "在持续迭代中保持清晰的视觉秩序与跨页连贯性。",
      "让设计语言、纯 UI 组件与工程实现保持单一事实来源。",
    ],
    toneOfVoice: "克制、直接、面向行动，不堆砌空泛形容词。",
    surfaceMode: "operate",
    strictness: "balanced",
    dials: {
      variance: 3,
      motion: 2,
      density: 3,
    },
    layoutFramework: {
      shell: "sidebar-top-header",
      gridColumns: 12,
      density: "comfortable",
      headerPattern: "page-title-breadcrumb-primary-actions",
    },
  };
}

export function createStarterPerceptualPatterns(): PerceptualPatterns {
  return {
    signaturePatterns: [
      "以克制的中性纸面底色为主，仅在核心主操作使用高辨识度强调色",
      "清晰的排版字阶对比与 4/8pt 间距韵律",
    ],
    antiPatterns: [
      "禁止使用无意义的蓝紫渐变、发光阴影和卡片套卡片",
      "禁止使用 Lorem ipsum 或 John Doe / Sarah Chen 等假占位文案",
    ],
    colorRatio: [
      { role: "中性底面与留白", proportion: "80%", guidance: "画布背景与卡片表面保持呼吸感" },
      { role: "文字与结构线", proportion: "15%", guidance: "高对比主文与柔和次级说明" },
      { role: "品牌强调色", proportion: "5%", guidance: "严格保留给主行动召唤与选中态" },
    ],
    densityTiers: {
      spacious: "用于页面首屏与关键聚焦区块，高字阶对比配宽裕留白",
      regular: "用于常规内容区与表单，标准间距与清晰分组",
      compact: "用于表格、侧栏与辅助元信息，紧凑行高与弱化边框",
    },
    interactionStates: [
      { state: "Hover", rule: "轻微降低不透明度或提亮表层，不做夸张位移动画" },
      { state: "Focus", rule: "清晰的 2px 强调色焦点环，保证键盘可达性" },
      { state: "Selected", rule: "使用强调色描边或浅色底面明确标识当前选中项" },
    ],
    motionFeel: "干脆克制（150–220ms ease-out），服务于空间反馈，不做夸张弹跳。",
    signatureMoments: [],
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
      data-murasaki-component="button"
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
  const perceptual = createStarterPerceptualPatterns();
  const principlesMd = createStarterPrinciplesMarkdown(input.name);
  const tokens = createStarterTokens();
  const starterButton = createStarterButtonComponent();
  const emptyPatterns: { patterns: Pattern[] } = { patterns: [] };
  const emptyExemplars: { exemplars: Exemplar[] } = { exemplars: [] };
  const emptyDdrs: { ddrs: Ddr[] } = { ddrs: [] };
  const emptyGlossary: { terms: GlossaryTerm[] } = { terms: [] };
  const emptyExperiments: { experiments: ExperimentNote[] } = { experiments: [] };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "murasaki.ds.json"), manifest),
    writeJsonAtomic(path.join(sandboxDir, "foundation", "foundation.json"), foundation),
    writeJsonAtomic(path.join(sandboxDir, "foundation", "perceptual.json"), perceptual),
    writeFileAtomic(path.join(sandboxDir, "foundation", "principles.md"), principlesMd),
    writeJsonAtomic(path.join(sandboxDir, "tokens", "tokens.dtcg.json"), tokens),
    writeJsonAtomic(path.join(sandboxDir, "components", "button.component.json"), starterButton),
    writeFileAtomic(path.join(sandboxDir, "code", "react", "Button.tsx"), createStarterButtonTsx()),
    writeJsonAtomic(path.join(sandboxDir, "patterns", "index.json"), emptyPatterns),
    writeJsonAtomic(path.join(sandboxDir, "exemplars", "index.json"), emptyExemplars),
    writeJsonAtomic(path.join(sandboxDir, "ddr", "index.json"), emptyDdrs),
    writeJsonAtomic(path.join(sandboxDir, "shared-language", "glossary.json"), emptyGlossary),
    writeJsonAtomic(path.join(sandboxDir, "shared-language", "experiments.json"), emptyExperiments),
  ]);
}
