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
  MotionAsset,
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
    iconography: {
      library: "Lucide Icons",
      strokeWidth: "1.5px",
      sizes: [
        { size: "12px", usage: "指示箭头、折叠三角与紧凑辅助徽标" },
        { size: "14px", usage: "小尺寸按钮、菜单行与标签内图标" },
        { size: "16px", usage: "默认尺寸：常规按钮、输入框、列表行与工具栏", default: true },
        { size: "20px", usage: "空状态与概览卡片主图标" },
      ],
      colorRules: [
        {
          state: "静默态",
          token: "semantic.text.muted",
          guidance: "工具栏、列表与输入框默认图标色",
        },
        {
          state: "悬停 / 激活态",
          token: "semantic.text.primary",
          guidance: "指针悬停或控件处于选中态",
        },
        {
          state: "状态提示",
          token: "semantic.accent.primary",
          guidance: "仅在徽章、告警或状态行中使用彩色",
        },
      ],
    },
    controlHeights: [
      { name: "Small", value: "28px", usage: "工具栏、标签与紧凑表格行" },
      { name: "Medium", value: "36px", usage: "默认按钮、输入框与选择器" },
      { name: "Large", value: "44px", usage: "表单主操作与弹窗" },
    ],
    layers: [
      {
        name: "Modal",
        level: 4,
        mechanism: "top-layer + backdrop",
        usage: "模态框与确认弹窗，锁定底层交互",
      },
      {
        name: "Overlays",
        level: 3,
        mechanism: "popover / portal",
        usage: "下拉菜单、浮层、提示框与选择器",
      },
      {
        name: "Toasts",
        level: 2,
        mechanism: "position: fixed",
        usage: "窗口角落提示，位于页面之上、弹窗之下",
      },
      {
        name: "Component Local",
        level: 1,
        mechanism: "z-index: 1–6",
        usage: "吸顶表头、拖拽手柄等组件局部层级",
      },
      { name: "Page", level: 0, mechanism: "auto", usage: "常规文档流页面内容，不设 z-index" },
    ],
    focus: {
      ringWidth: "2px",
      offset: "2px",
      insideOffset: "-2px",
      colorToken: "semantic.accent.primary",
      textFieldRule: "输入框与文本域在聚焦时仅加深边框，不额外绘制外发光环",
    },
    motionSpec: {
      easings: [
        {
          name: "Studio Ease",
          value: "cubic-bezier(0.22, 1, 0.36, 1)",
          usage: "默认进入、滑移与容器形变",
          curve: "M2 30 C 9 6, 14 2, 30 2",
        },
        {
          name: "Spring Pop",
          value: "cubic-bezier(0.34, 1.56, 0.64, 1)",
          usage: "仅用于轻度微弹确认反馈，不用于跨屏位移",
          curve: "M2 30 C 12 -6, 18 2, 30 2",
        },
      ],
      durations: [
        { name: "Instant", ms: 120, usage: "悬停色变与按钮按压微缩" },
        { name: "Quick", ms: 160, usage: "淡入淡出、箭头旋转与提示出现" },
        { name: "Standard", ms: 220, usage: "菜单、浮层展开与高亮滑移" },
        { name: "Calm", ms: 320, usage: "面板尺寸变化与卡片重组" },
      ],
      patterns: [
        {
          name: "Rise",
          kind: "rise",
          property: "opacity, translateY",
          usage: "新消息或卡片从下方 4px 轻柔浮现",
        },
        { name: "Pop", kind: "pop", property: "scale 0.92 → 1", usage: "选中确认态的轻度回弹" },
        {
          name: "Glide",
          kind: "glide",
          property: "transform",
          usage: "标签页或分段控制器指示器滑动",
        },
        {
          name: "Sheen",
          kind: "sheen",
          property: "background-position",
          usage: "加载中或运行中文字的微光扫过",
        },
        { name: "Pulse", kind: "pulse", property: "opacity", usage: "Agent 运行状态像素点阵呼吸" },
      ],
      reducedMotionRule:
        "在 prefers-reduced-motion 下关闭位移动画，仅保留状态切换与轻度透明度变化。",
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
        slate100: { $type: "color", $value: "#f1f5f9" },
        slate200: { $type: "color", $value: "#e2e8f0" },
        slate300: { $type: "color", $value: "#cbd5e1" },
        slate500: { $type: "color", $value: "#64748b" },
        slate900: { $type: "color", $value: "#0f172a" },
        blue600: { $type: "color", $value: "#2563eb" },
        blue700: { $type: "color", $value: "#1d4ed8" },
        emerald600: { $type: "color", $value: "#16a34a" },
        amber600: { $type: "color", $value: "#d97706" },
        red600: { $type: "color", $value: "#dc2626" },
        white: { $type: "color", $value: "#ffffff" },
      },
      font: {
        sans: {
          $type: "fontFamily",
          $value: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
        },
        mono: {
          $type: "fontFamily",
          $value: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        },
      },
      fontSize: {
        xs: { $type: "dimension", $value: "12px" },
        sm: { $type: "dimension", $value: "13px" },
        base: { $type: "dimension", $value: "14px" },
        lg: { $type: "dimension", $value: "16px" },
        xl: { $type: "dimension", $value: "20px" },
      },
      space: {
        "0_5": { $type: "dimension", $value: "2px" },
        1: { $type: "dimension", $value: "4px" },
        "1_5": { $type: "dimension", $value: "6px" },
        2: { $type: "dimension", $value: "8px" },
        3: { $type: "dimension", $value: "12px" },
        4: { $type: "dimension", $value: "16px" },
        6: { $type: "dimension", $value: "24px" },
      },
      radius: {
        sm: { $type: "borderRadius", $value: "5px" },
        md: { $type: "borderRadius", $value: "7px" },
        lg: { $type: "borderRadius", $value: "10px" },
      },
      shadow: {
        card: {
          $type: "shadow",
          $value: "0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 1px 2px 0 rgba(0, 0, 0, 0.05)",
        },
        popover: {
          $type: "shadow",
          $value: "0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 8px 24px -6px rgba(0, 0, 0, 0.14)",
        },
      },
      duration: {
        instant: { $type: "duration", $value: "120ms" },
        quick: { $type: "duration", $value: "160ms" },
        standard: { $type: "duration", $value: "220ms" },
      },
    },
    semantic: {
      bg: {
        canvas: { $type: "color", $value: "{primitive.color.slate50}" },
        surface: { $type: "color", $value: "{primitive.color.white}" },
        subtle: { $type: "color", $value: "{primitive.color.slate100}" },
      },
      text: {
        primary: { $type: "color", $value: "{primitive.color.slate900}" },
        muted: { $type: "color", $value: "{primitive.color.slate500}" },
        onAccent: { $type: "color", $value: "{primitive.color.white}" },
      },
      border: {
        default: { $type: "color", $value: "{primitive.color.slate200}" },
        strong: { $type: "color", $value: "{primitive.color.slate300}" },
      },
      accent: {
        primary: { $type: "color", $value: "{primitive.color.blue600}" },
        primaryHover: { $type: "color", $value: "{primitive.color.blue700}" },
      },
      status: {
        success: { $type: "color", $value: "{primitive.color.emerald600}" },
        warning: { $type: "color", $value: "{primitive.color.amber600}" },
        danger: { $type: "color", $value: "{primitive.color.red600}" },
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
    category: "Buttons",
    description: "Primary interactive trigger for mutations, confirmations, and dialog actions.",
    sourceFile: "code/react/Button.tsx",
    specimen: {
      file: "code/react/Button.specimen.tsx",
      export: "ButtonSpecimen",
    },
    props: [
      {
        name: "variant",
        type: '"primary" | "secondary" | "ghost" | "destructive"',
        default: '"primary"',
        description: "Visual hierarchy of the action.",
      },
      {
        name: "size",
        type: '"sm" | "md" | "lg"',
        default: '"md"',
        description: "Control height aligned with the spacing scale (28, 36, or 44px).",
      },
      {
        name: "iconPosition",
        type: '"none" | "start" | "end"',
        default: '"none"',
        description: "Optional leading or trailing icon slot.",
      },
      {
        name: "disabled",
        type: "boolean",
        default: "false",
        description: "Disables pointer and keyboard activation.",
      },
    ],
    usage: {
      whenToUse: [
        "Triggering a form submission, record mutation, or opening a creation/edit workflow.",
        "Confirming or cancelling an explicit user decision inside a dialog or drawer footer.",
      ],
      whenNotToUse: [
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
    motion: [
      "Pressing scales gently to 97% with a 120ms studio ease transition.",
      "Respects prefers-reduced-motion by disabling scale transforms.",
    ],
    responsive: [
      "On touch devices (pointer: coarse), tap targets expand to at least 40px height.",
      "Long labels wrap or truncate gracefully inside narrow containers without breaking icon alignment.",
    ],
    keyboard: ["Enter / Space: Activate the button"],
    a11y: [
      "Built on native button semantics so focus, keyboard activation, and form submission work out of the box.",
      "Icon-only buttons must provide an explicit aria-label.",
    ],
    related: [],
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

export function createStarterButtonSpecimenTsx(): string {
  return `import { useState } from "react";
import { Button } from "./Button";

export function ButtonSpecimen() {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">Styles</div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="primary">Save changes</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
          Icons &amp; Sizes
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" size="sm" iconPosition="start">
            Small
          </Button>
          <Button variant="primary" size="md" iconPosition="end">
            Continue
          </Button>
          <Button variant="secondary" size="lg">
            Large action
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
          States &amp; Feedback
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="secondary"
            onClick={() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            }}
          >
            {copied ? "Copied!" : "Copy token"}
          </Button>
          <Button variant="secondary" disabled>
            Disabled
          </Button>
        </div>
      </div>
    </div>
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
  const emptyMotions: { motions: MotionAsset[] } = { motions: [] };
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
    writeFileAtomic(
      path.join(sandboxDir, "code", "react", "Button.specimen.tsx"),
      createStarterButtonSpecimenTsx(),
    ),
    writeJsonAtomic(path.join(sandboxDir, "patterns", "index.json"), emptyPatterns),
    writeJsonAtomic(path.join(sandboxDir, "exemplars", "index.json"), emptyExemplars),
    writeJsonAtomic(path.join(sandboxDir, "motions", "index.json"), emptyMotions),
    writeJsonAtomic(path.join(sandboxDir, "ddr", "index.json"), emptyDdrs),
    writeJsonAtomic(path.join(sandboxDir, "shared-language", "glossary.json"), emptyGlossary),
    writeJsonAtomic(path.join(sandboxDir, "shared-language", "experiments.json"), emptyExperiments),
  ]);
}
