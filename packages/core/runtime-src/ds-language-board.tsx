import {
  Component,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";

export type DsLanguageSection = "overview" | "colors" | "typography" | "spacing" | "motion";
export type DsLanguageLocale = "zh-CN" | "en";

export interface DsFlatTokenItem {
  path: string;
  tier: "primitive" | "semantic" | "component" | "other";
  type: string;
  rawValue: string;
  resolvedValue: string;
}

export interface DsTokenSourceInfo {
  sourceId?: string;
  sourceLabel?: string;
  sourceKind?: string;
  overrides?: {
    sourceId?: string;
    sourceLabel?: string;
    previousValue?: string;
  };
}

interface RenderTargetLike {
  file: string;
  export?: string;
  props?: Record<string, unknown>;
}

interface PrincipleLike {
  id?: string;
  title?: string;
  statement?: string;
  specimen?: RenderTargetLike;
}

interface IconographySizeLike {
  size: string;
  usage: string;
  default?: boolean;
}

interface ControlHeightLike {
  name: string;
  value: string;
  usage: string;
}

interface LayerLike {
  name: string;
  level: number;
  mechanism: string;
  usage: string;
}

interface MotionEasingLike {
  name: string;
  value: string;
  usage: string;
  curve?: string;
}

interface MotionDurationLike {
  name: string;
  ms: number;
  usage: string;
}

interface MotionPatternLike {
  name: string;
  kind?: string;
  property?: string;
  usage: string;
  specimen?: RenderTargetLike;
}

interface InteractionStateLike {
  state: string;
  rule: string;
  specimen?: RenderTargetLike;
}

interface PerceptualLike {
  iconography?: {
    library?: string;
    strokeWidth?: string;
    sizes?: IconographySizeLike[];
  };
  controlHeights?: ControlHeightLike[];
  layers?: LayerLike[];
  motionFeel?: string;
  densityTiers?: { spacious?: string; regular?: string; compact?: string };
  focus?: {
    ringWidth?: string;
    offset?: string;
    insideOffset?: string;
    colorToken?: string;
    textFieldRule?: string;
  };
  interactionStates?: InteractionStateLike[];
  motionSpec?: {
    easings?: MotionEasingLike[];
    durations?: MotionDurationLike[];
    patterns?: MotionPatternLike[];
    reducedMotionRule?: string;
  };
}

interface SnapshotLike {
  manifest?: { id?: string; name?: string; description?: string };
  foundation?: { principles?: Array<string | PrincipleLike> };
  perceptual?: PerceptualLike;
  tokens?: Record<string, unknown>;
  assets?: Array<{
    id?: string;
    name?: string;
    collectionId?: string;
    description?: string;
    specimen?: RenderTargetLike;
  }>;
}

export interface DsLanguageBoardProps {
  dsId: string;
  section?: DsLanguageSection;
  locale?: DsLanguageLocale;
  basePrefix?: string;
  sourceKind?: "local" | "upstream";
  snapshot?: SnapshotLike;
  flatTokens?: DsFlatTokenItem[];
  tokenSources?: Record<string, DsTokenSourceInfo>;
}

const SECTION_ORDER: DsLanguageSection[] = [
  "overview",
  "colors",
  "typography",
  "spacing",
  "motion",
];

type BoardDict = Record<string, string>;

const DICTIONARY: Record<DsLanguageLocale, BoardDict> = {
  "zh-CN": {
    designSystemGroup: "设计语言",
    tokensIntro: "统一的设计变量来源，覆盖色彩、排版、间距与动效规范。",
    navOverview: "概览",
    navColors: "色彩",
    navTypography: "排版与图标",
    navSpacingShape: "间距与形态",
    navMotionInteraction: "动效与交互",
    navFoundation: "基础规范",
    corePrimitives: "核心基础组件",
    tierSemantic: "语义层 Tokens",
    tierPrimitive: "基础层 Tokens",
    tierComponent: "组件层 Tokens",
    tierOther: "其他 Tokens",
    emptyShort: "暂无",
    copyToken: "复制 CSS 变量",
    copied: "已复制",
    fontFamilies: "字体家族",
    typeScale: "字阶规范",
    iconographySpec: "图标规范",
    iconDefaultLibrary: "Lucide Icons",
    iconStrokeUnit: "描边",
    iconSizeCompact: "紧凑标记与徽标",
    iconSizeDefault: "默认控件与导航",
    iconSizeSection: "分区标题与空态",
    spacingScale: "间距步进",
    controlHeights: "控件统一高度",
    controlSmall: "小号",
    controlSmallUsage: "工具栏、标签与紧凑控件",
    controlMedium: "中号",
    controlMediumUsage: "默认按钮与输入框",
    controlLarge: "大号",
    controlLargeUsage: "表单与主要操作",
    radiusSpec: "圆角规范",
    shadowsSpec: "阴影与海拔",
    layersSpec: "层级栈",
    layerBase: "基础层",
    layerBaseUsage: "页面背景与主体内容",
    layerSticky: "吸顶层",
    layerStickyUsage: "顶部导航与吸顶栏",
    layerPopover: "弹出层",
    layerPopoverUsage: "菜单、提示与下拉浮层",
    layerModal: "模态层",
    layerModalUsage: "对话框与抽屉",
    motionFeelLabel: "动效感受",
    motionEasings: "缓动曲线",
    motionDurations: "时长节拍",
    motionPatterns: "动效模式",
    motionPatternsHint: "悬停任意行即可预览动效。",
    interactionStates: "全局交互状态",
    focusSpec: "焦点环规范",
    focusOutside: "默认外置焦点环",
    focusTextField: "输入框聚焦",
    focusValue: "焦点环 / 偏移",
    easeOutName: "缓出",
    easeOutUsage: "进入、抽屉、卡片与面板切换默认曲线",
    springPopName: "弹性回弹",
    springPopUsage: "开关、勾选等紧凑微反馈",
    durationFast: "快速",
    durationFastUsage: "悬停、按压与焦点环",
    durationNormal: "常规",
    durationNormalUsage: "浮层、卡片、折叠与标签页",
    durationSlow: "慢速",
    durationSlowUsage: "对话框、抽屉与布局过渡",
    patternRiseName: "上浮进入",
    patternRiseUsage: "新消息、卡片与浮层面板向上落位",
    patternPopName: "触感回弹",
    patternPopUsage: "复选框、徽标与确认状态轻微回弹",
    patternGlideName: "滑动跟随",
    patternGlideUsage: "分段指示器与滑动标签平滑跟随",
    patternSheenName: "流光",
    patternSheenUsage: "Agent 思考与加载占位",
    patternFallback: "250ms",
    specimenLoading: "画板加载中…",
    specimenError: "画板渲染失败",
    boardLoading: "正在读取设计语言…",
    boardLoadError: "无法加载设计语言数据",
    principles: "设计原则",
    defaultLayersMechanism: "层级",
  },
  en: {
    designSystemGroup: "Design System",
    tokensIntro: "A single source of design variables spanning color, type, spacing and motion.",
    navOverview: "Overview",
    navColors: "Colors",
    navTypography: "Typography & Icons",
    navSpacingShape: "Spacing & Shape",
    navMotionInteraction: "Motion & Interaction",
    navFoundation: "Foundation",
    corePrimitives: "Core Primitives",
    tierSemantic: "Semantic tokens",
    tierPrimitive: "Primitive tokens",
    tierComponent: "Component tokens",
    tierOther: "Other tokens",
    emptyShort: "Empty",
    copyToken: "Copy CSS variable",
    copied: "Copied",
    fontFamilies: "Font Families",
    typeScale: "Type Scale",
    iconographySpec: "Iconography",
    iconDefaultLibrary: "Lucide Icons",
    iconStrokeUnit: "stroke",
    iconSizeCompact: "Compact indicators and badges",
    iconSizeDefault: "Default UI controls and navigation",
    iconSizeSection: "Section headers and empty states",
    spacingScale: "Spacing Steps",
    controlHeights: "Control Heights",
    controlSmall: "Small",
    controlSmallUsage: "Toolbars, chips and compact controls",
    controlMedium: "Medium",
    controlMediumUsage: "Default button and input",
    controlLarge: "Large",
    controlLargeUsage: "Forms and prominent actions",
    radiusSpec: "Radius",
    shadowsSpec: "Shadows & Elevation",
    layersSpec: "Layers",
    layerBase: "Base",
    layerBaseUsage: "Page background and primary content",
    layerSticky: "Sticky",
    layerStickyUsage: "Headers and sticky bars",
    layerPopover: "Popover",
    layerPopoverUsage: "Menus, tooltips and dropdowns",
    layerModal: "Modal",
    layerModalUsage: "Dialogs and drawers",
    motionFeelLabel: "Motion Feel",
    motionEasings: "Easings",
    motionDurations: "Durations",
    motionPatterns: "Motion Patterns",
    motionPatternsHint: "Hover a row to preview the motion.",
    interactionStates: "Interaction States",
    focusSpec: "Focus Ring",
    focusOutside: "Outside Ring",
    focusTextField: "Text Fields",
    focusValue: "ring / offset",
    easeOutName: "Ease out",
    easeOutUsage: "Default for enters, drawers, cards and panel transitions",
    springPopName: "Spring pop",
    springPopUsage: "Compact micro-feedback like toggles and checkmarks",
    durationFast: "Fast",
    durationFastUsage: "Hover states, press and focus rings",
    durationNormal: "Normal",
    durationNormalUsage: "Popovers, cards, accordions and tabs",
    durationSlow: "Slow",
    durationSlowUsage: "Dialogs, sheets and layout transitions",
    patternRiseName: "Rise in",
    patternRiseUsage: "New messages, cards and floating panels settle upward",
    patternPopName: "Tactile pop",
    patternPopUsage: "Checkboxes, badges and confirmed states spring slightly past rest",
    patternGlideName: "Glide",
    patternGlideUsage: "Segmented indicators and sliding tabs track smoothly",
    patternSheenName: "Shimmer",
    patternSheenUsage: "Active agent thinking and loading placeholders",
    patternFallback: "250ms",
    specimenLoading: "Loading specimen…",
    specimenError: "Specimen failed to render",
    boardLoading: "Loading design language…",
    boardLoadError: "Unable to load design language data",
    principles: "Principles",
    defaultLayersMechanism: "layer",
  },
};

const BOARD_CSS = `
.dslb-root {
  --dslb-bg: var(--semantic-bg-canvas, #f8fafc);
  --dslb-surface: var(--semantic-bg-surface, #ffffff);
  --dslb-subtle: var(--semantic-bg-subtle, #f1f5f9);
  --dslb-fg: var(--semantic-text-primary, #0f172a);
  --dslb-muted: var(--semantic-text-muted, #64748b);
  --dslb-border: var(--semantic-border-default, #e2e8f0);
  --dslb-border-strong: var(--semantic-border-strong, #cbd5e1);
  --dslb-accent: var(--semantic-accent-primary, #2563eb);
  --dslb-success: var(--semantic-status-success, #16a34a);
  --dslb-radius-md: var(--primitive-radius-md, 8px);
  --dslb-radius-lg: var(--primitive-radius-lg, 12px);
  --dslb-shadow-card: var(--primitive-shadow-card, 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.04));
  box-sizing: border-box;
  min-height: 100vh;
  width: 100%;
  background: var(--dslb-bg);
  color: var(--dslb-fg);
  font-family: "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  padding: 24px 20px 64px;
  -webkit-font-smoothing: antialiased;
}
.dslb-root *, .dslb-root *::before, .dslb-root *::after { box-sizing: border-box; }
.dslb-inner { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; }
.dslb-header { display: flex; flex-direction: column; gap: 6px; }
.dslb-eyebrow { font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--dslb-muted); }
.dslb-title { margin: 0; font-size: 24px; line-height: 32px; font-weight: 600; letter-spacing: -0.025em; }
.dslb-subtitle { margin: 0; font-size: 14px; line-height: 20px; color: var(--dslb-muted); }
.dslb-tray-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.dslb-tray-card {
  display: flex; flex-direction: column; text-align: left; padding: 0; overflow: hidden;
  border: 1px solid var(--dslb-border); border-radius: var(--dslb-radius-lg);
  background: var(--dslb-surface); color: var(--dslb-fg); cursor: pointer;
  box-shadow: var(--dslb-shadow-card); transition: transform 120ms ease, border-color 120ms ease;
  font: inherit;
}
.dslb-tray-card:hover { border-color: var(--dslb-border-strong); transform: translateY(-1px); }
.dslb-tray-card:active { transform: scale(0.99); }
.dslb-tray-art { display: flex; align-items: center; justify-content: center; height: 92px; }
.dslb-tray-footer {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 10px; border-top: 1px solid var(--dslb-border);
  font-size: 13px; font-weight: 500;
}
.dslb-tray-count { font-weight: 400; color: var(--dslb-muted); font-variant-numeric: tabular-nums; }
.dslb-spec-section { display: flex; flex-direction: column; gap: 8px; }
.dslb-spec-section-title { margin: 0 0 0 2px; font-size: 13px; font-weight: 600; color: var(--dslb-muted); }
.dslb-spec-section-note { margin: -4px 0 2px 2px; max-width: 640px; font-size: 12.5px; line-height: 19px; color: var(--dslb-muted); }
.dslb-spec-list {
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--dslb-border); border-radius: var(--dslb-radius-lg);
  background: var(--dslb-surface); box-shadow: var(--dslb-shadow-card);
}
.dslb-spec-row {
  display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; align-items: center; gap: 12px;
  min-height: 56px; padding: 8px 12px 8px 10px; border-bottom: 1px solid var(--dslb-border);
}
.dslb-spec-row:last-child { border-bottom: none; }
.dslb-row-preview { display: grid; place-items: center; min-height: 40px; }
.dslb-row-body { display: grid; min-width: 0; gap: 2px; }
.dslb-row-name { font-size: 13.5px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dslb-row-sub { font-size: 12px; color: var(--dslb-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dslb-row-value-wrap { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.dslb-row-value { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--dslb-muted); font-variant-numeric: tabular-nums; }
.dslb-copy-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0;
  border: none; border-radius: 6px; background: transparent; color: var(--dslb-muted); cursor: pointer;
  opacity: 0; transition: opacity 120ms ease, background 120ms ease;
}
.dslb-spec-row:hover .dslb-copy-btn, .dslb-copy-btn:focus-visible { opacity: 1; }
.dslb-copy-btn:hover { background: var(--dslb-subtle); color: var(--dslb-fg); }
.dslb-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.dslb-swatch {
  width: 32px; height: 32px; padding: 0; border-radius: var(--dslb-radius-md); cursor: pointer;
  border: 1px solid rgba(15, 23, 42, 0.12); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25);
}
.dslb-palette-dot { width: 18px; height: 18px; border-radius: 999px; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08); }
.dslb-type-sample { font-size: 20px; font-weight: 500; letter-spacing: -0.02em; }
.dslb-size-sample { font-weight: 500; letter-spacing: -0.02em; line-height: 1; }
.dslb-space-bar { height: 20px; border-radius: 3px; background: color-mix(in srgb, var(--dslb-fg) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dslb-fg) 22%, transparent); }
.dslb-control-sample { width: 30px; border-radius: 6px; background: var(--dslb-surface); box-shadow: 0 0 0 1px var(--dslb-border-strong), 0 1px 2px rgba(0, 0, 0, 0.05); }
.dslb-radius-sample { display: block; width: 28px; height: 28px; margin: 10px 0 0 10px; border-top: 2px solid color-mix(in srgb, var(--dslb-fg) 35%, transparent); border-left: 2px solid color-mix(in srgb, var(--dslb-fg) 35%, transparent); }
.dslb-shadow-sample { width: 30px; height: 24px; border-radius: 7px; background: var(--dslb-surface); }
.dslb-layer-stack { position: relative; display: block; width: 30px; height: 30px; }
.dslb-layer-bar { position: absolute; left: 3px; height: 6px; width: 24px; border-radius: 2px; background: var(--dslb-surface); box-shadow: 0 0 0 1px var(--dslb-border); }
.dslb-layer-bar-active { background: var(--dslb-fg); box-shadow: none; }
.dslb-motion-track { position: relative; width: 32px; height: 4px; overflow: hidden; border-radius: 999px; background: var(--dslb-border); }
.dslb-motion-fill { position: absolute; inset: 0; border-radius: 999px; background: var(--dslb-fg); transform-origin: left center; transition-property: transform; transition-timing-function: ease-out; }
.dslb-motion-play-rise { animation: dslb-rise 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.dslb-motion-play-pop { animation: dslb-pop 180ms cubic-bezier(0.34, 1.56, 0.64, 1); }
.dslb-motion-play-glide { animation: dslb-glide 280ms cubic-bezier(0.22, 1, 0.36, 1); }
.dslb-motion-play-sheen { animation: dslb-sheen 1.4s linear infinite; }
.dslb-pattern-card { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-bottom: 1px solid var(--dslb-border); }
.dslb-pattern-card:last-child { border-bottom: none; }
.dslb-pattern-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.dslb-pattern-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.dslb-specimen-frame { border: 1px dashed var(--dslb-border); border-radius: var(--dslb-radius-md); background: var(--dslb-bg); padding: 14px; overflow: auto; }
.dslb-specimen-frame[data-specimen-status="error"] { border-color: #fecaca; background: #fef2f2; color: #991b1b; }
.dslb-specimen-error { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.dslb-specimen-loading { font-size: 12px; color: var(--dslb-muted); }
.dslb-empty { padding: 36px 16px; text-align: center; font-size: 13px; color: var(--dslb-muted); }
.dslb-principle-row { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--dslb-border); }
.dslb-principle-row:last-child { border-bottom: none; }
.dslb-principle-title { display: flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 500; }
.dslb-principle-statement { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--dslb-muted); }
.dslb-pill { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 4px; background: var(--dslb-subtle); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: var(--dslb-muted); }
.dslb-pager { display: flex; align-items: center; justify-content: space-between; padding-top: 8px; }
.dslb-pager-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px;
  border: none; border-radius: 8px; background: transparent; color: var(--dslb-muted);
  font: inherit; font-size: 13px; cursor: pointer; transition: background 120ms ease, color 120ms ease;
}
.dslb-pager-btn:hover { background: var(--dslb-subtle); color: var(--dslb-fg); }
.dslb-component-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; padding: 10px; }
.dslb-component-chip { display: flex; align-items: center; min-height: 34px; padding: 0 10px; border-radius: 8px; background: var(--dslb-subtle); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dslb-error-card { max-width: 640px; margin: 48px auto; padding: 20px; border-radius: 12px; border: 1px solid #fecaca; background: #fff; color: #991b1b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
@keyframes dslb-rise { from { transform: translateY(8px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
@keyframes dslb-pop { 0% { transform: scale(0.82); } 60% { transform: scale(1.12); } 100% { transform: scale(1); } }
@keyframes dslb-glide { from { transform: translateX(-10px); } to { transform: translateX(0); } }
@keyframes dslb-sheen { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
`;

function parseLengthToPx(val: string): number | null {
  const s = val.trim().toLowerCase();
  const pxMatch = /^(\d+(?:\.\d+)?)px$/.exec(s);
  if (pxMatch?.[1]) return Number(pxMatch[1]);
  const remMatch = /^(\d+(?:\.\d+)?)(?:rem|em)$/.exec(s);
  if (remMatch?.[1]) return Math.round(Number(remMatch[1]) * 16);
  return null;
}

function svgIcon(path: string, size = 16): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const COPY_ICON_PATH = "M9 9h10v10H9z M5 15H3V3h12v2";
const CHECK_ICON_PATH = "M4 12l5 5L20 6";
const ARROW_LEFT_PATH = "M15 18l-6-6 6-6";
const ARROW_RIGHT_PATH = "M9 6l6 6-6 6";
const SPARKLES_PATH =
  "M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8L12 3z M19 15l.9 2.2L22 18l-2.1.8L19 21l-.9-2.2L16 18l2.1-.8L19 15z";
const LAYERS_PATH = "M12 3l9 5-9 5-9-5 9-5z M3 13l9 5 9-5 M3 17l9 5 9-5";

function buildSpecimenUrl(
  specimen: RenderTargetLike,
  props: {
    dsId: string;
    basePrefix?: string;
    sourceKind?: "local" | "upstream";
  },
): string {
  const base = (props.basePrefix ?? "").replace(/\/+$/, "");
  const cleanFile = specimen.file.replace(/^\/+/, "");
  const encodedFile = cleanFile
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  if (props.sourceKind === "upstream") {
    return `${base}/__murasaki/ds/${encodeURIComponent(props.dsId)}/${encodedFile}`;
  }
  return `${base}/__murasaki/module/design-systems/${encodeURIComponent(props.dsId)}/${encodedFile}`;
}

function resolveModuleComponent(
  mod: Record<string, unknown>,
  exportName?: string,
): ComponentType<Record<string, unknown>> {
  const isRenderable = (value: unknown): boolean =>
    typeof value === "function" ||
    (Boolean(value) &&
      typeof value === "object" &&
      typeof (value as { $$typeof?: unknown }).$$typeof === "symbol");
  if (exportName) {
    if (exportName === "default") {
      if (isRenderable(mod.default)) {
        return mod.default as ComponentType<Record<string, unknown>>;
      }
      throw new Error("Specimen module has no default export.");
    }
    const candidate = mod[exportName];
    if (isRenderable(candidate)) {
      return candidate as ComponentType<Record<string, unknown>>;
    }
    const available = Object.keys(mod).filter((key) => !key.startsWith("__"));
    throw new Error(
      `Specimen export "${exportName}" was not found. Available: ${available.length > 0 ? available.join(", ") : "(none)"}.`,
    );
  }
  if (isRenderable(mod.default)) {
    return mod.default as ComponentType<Record<string, unknown>>;
  }
  const pascalKey = Object.keys(mod).find((key) => /^[A-Z]/.test(key) && isRenderable(mod[key]));
  if (pascalKey) {
    return mod[pascalKey] as ComponentType<Record<string, unknown>>;
  }
  throw new Error("Specimen module has no React component export.");
}

interface SpecimenErrorBoundaryProps {
  file: string;
  messagePrefix: string;
  children: ReactNode;
}

interface SpecimenErrorBoundaryState {
  error: Error | null;
}

class SpecimenErrorBoundary extends Component<
  SpecimenErrorBoundaryProps,
  SpecimenErrorBoundaryState
> {
  constructor(props: SpecimenErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): SpecimenErrorBoundaryState {
    return { error };
  }

  override render() {
    if (this.state.error) {
      const message = this.state.error.message || String(this.state.error);
      return (
        <div
          className="dslb-specimen-frame"
          data-murasaki-specimen-error="true"
          data-murasaki-specimen-file={this.props.file}
          data-specimen-status="error"
        >
          <div className="dslb-specimen-error">
            {this.props.messagePrefix}: {this.props.file}
            {"\n"}
            {message}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function SpecimenHost({
  specimen,
  dsId,
  sourceKind,
  basePrefix,
  t,
}: {
  specimen: RenderTargetLike;
  dsId: string;
  sourceKind?: "local" | "upstream";
  basePrefix?: string;
  t: (key: string) => string;
}) {
  const [state, setState] = useState<{
    status: "loading" | "ready" | "error";
    Component?: ComponentType<Record<string, unknown>>;
    error?: string;
  }>({ status: "loading" });

  const specimenKey = `${specimen.file}::${specimen.export ?? "default"}`;
  const specimenExport = specimen.export;
  const specimenUrl = buildSpecimenUrl(specimen, { dsId, sourceKind, basePrefix });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void import(/* @vite-ignore */ specimenUrl)
      .then((mod: Record<string, unknown>) => {
        if (cancelled) return;
        try {
          const Component = resolveModuleComponent(mod, specimenExport);
          setState({ status: "ready", Component });
        } catch (error) {
          setState({
            status: "error",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [specimenExport, specimenUrl]);

  if (state.status === "loading") {
    return (
      <div
        className="dslb-specimen-frame"
        data-murasaki-specimen="true"
        data-specimen-status="loading"
      >
        <div className="dslb-specimen-loading">{t("specimenLoading")}</div>
      </div>
    );
  }
  if (state.status === "error" || !state.Component) {
    return (
      <div
        className="dslb-specimen-frame"
        data-murasaki-specimen="true"
        data-murasaki-specimen-error="true"
        data-murasaki-specimen-file={specimen.file}
        data-specimen-status="error"
      >
        <div className="dslb-specimen-error">
          {t("specimenError")}: {specimen.file}
          {"\n"}
          {state.error ?? "Unable to import specimen module."}
        </div>
      </div>
    );
  }
  const SpecimenComponent = state.Component;
  return (
    <SpecimenErrorBoundary
      key={specimenKey}
      file={specimen.file}
      messagePrefix={t("specimenError")}
    >
      <div
        className="dslb-specimen-frame"
        data-murasaki-specimen="true"
        data-murasaki-specimen-file={specimen.file}
        data-specimen-status="ready"
      >
        <SpecimenComponent {...(specimen.props ?? {})} />
      </div>
    </SpecimenErrorBoundary>
  );
}

function SpecSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="dslb-spec-section">
      <h3 className="dslb-spec-section-title">{title}</h3>
      {note ? <p className="dslb-spec-section-note">{note}</p> : null}
      <div className="dslb-spec-list">{children}</div>
    </section>
  );
}

function SpecRow({
  preview,
  name,
  sub,
  value,
  onCopy,
  copied,
  copyTitle,
  className,
  style,
}: {
  preview: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  value?: string;
  onCopy?: () => void;
  copied?: boolean;
  copyTitle?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={className ? `dslb-spec-row ${className}` : "dslb-spec-row"} style={style}>
      <div className="dslb-row-preview">{preview}</div>
      <div className="dslb-row-body">
        <div className="dslb-row-name">{name}</div>
        {sub ? <div className="dslb-row-sub">{sub}</div> : null}
      </div>
      {value ? (
        <div className="dslb-row-value-wrap">
          <span className="dslb-row-value" title={value}>
            {value}
          </span>
          {onCopy ? (
            <button
              type="button"
              className="dslb-copy-btn"
              onClick={onCopy}
              aria-label={copyTitle ?? "Copy token"}
              title={copyTitle}
            >
              {copied ? svgIcon(CHECK_ICON_PATH, 14) : svgIcon(COPY_ICON_PATH, 14)}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function navigateToSection(
  dsId: string,
  section: DsLanguageSection,
  locale: DsLanguageLocale,
): void {
  try {
    const params = new URLSearchParams(window.location.search);
    params.set("builtin", "ds-language");
    params.set("dsId", dsId);
    params.set("section", section);
    params.set("locale", locale);
    window.location.assign(`${window.location.pathname}?${params.toString()}`);
  } catch {
    // Ignore navigation errors in restricted environments
  }
}

export function DsLanguageBoard(props: DsLanguageBoardProps) {
  const locale: DsLanguageLocale = props.locale === "en" ? "en" : "zh-CN";
  const section: DsLanguageSection =
    props.section && SECTION_ORDER.includes(props.section) ? props.section : "overview";
  const dict = DICTIONARY[locale];
  const t = (key: string): string => dict[key] ?? DICTIONARY.en[key] ?? key;
  const [snapshot, setSnapshot] = useState<SnapshotLike | null>(props.snapshot ?? null);
  const [flatTokens, setFlatTokens] = useState<DsFlatTokenItem[] | null>(props.flatTokens ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [hoveredMotion, setHoveredMotion] = useState<string | null>(null);

  useEffect(() => {
    if (props.snapshot) setSnapshot(props.snapshot);
  }, [props.snapshot]);
  useEffect(() => {
    if (props.flatTokens) setFlatTokens(props.flatTokens);
  }, [props.flatTokens]);

  useEffect(() => {
    if (snapshot && flatTokens) return;
    let cancelled = false;
    const base = (props.basePrefix ?? "").replace(/\/+$/, "");
    fetch(`${base}/__murasaki/ds-snapshot?dsId=${encodeURIComponent(props.dsId)}`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error((await response.text()) || `HTTP ${response.status}`);
        }
        return (await response.json()) as {
          snapshot: SnapshotLike;
          flatTokens: DsFlatTokenItem[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        setSnapshot(data.snapshot);
        setFlatTokens(data.flatTokens);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [props.basePrefix, props.dsId, flatTokens, snapshot]);

  const tokens = flatTokens ?? [];
  const colorTokens = useMemo(() => tokens.filter((token) => token.type === "color"), [tokens]);
  const semanticColors = useMemo(
    () => colorTokens.filter((token) => token.tier === "semantic"),
    [colorTokens],
  );
  const primitiveColors = useMemo(
    () => colorTokens.filter((token) => token.tier === "primitive"),
    [colorTokens],
  );
  const otherColors = useMemo(
    () => colorTokens.filter((token) => token.tier !== "semantic" && token.tier !== "primitive"),
    [colorTokens],
  );
  const fontFamilyTokens = useMemo(
    () =>
      tokens.filter((token) => token.type === "fontFamily" || token.path.includes("font.family")),
    [tokens],
  );
  const fontSizeTokens = useMemo(
    () =>
      tokens.filter((token) => token.path.includes("font.size") || token.path.includes("fontSize")),
    [tokens],
  );
  const spacingTokens = useMemo(
    () => tokens.filter((token) => token.path.includes("space") || token.path.includes("spacing")),
    [tokens],
  );
  const radiusTokens = useMemo(
    () => tokens.filter((token) => token.path.includes("radius")),
    [tokens],
  );
  const shadowTokens = useMemo(
    () => tokens.filter((token) => token.type === "shadow" || token.path.includes("shadow")),
    [tokens],
  );
  const motionTokens = useMemo(
    () =>
      tokens.filter(
        (token) =>
          token.type === "duration" ||
          token.type === "cubicBezier" ||
          token.path.includes("motion") ||
          token.path.includes("duration") ||
          token.path.includes("ease"),
      ),
    [tokens],
  );

  const copyCssVar = (tokenPath: string): void => {
    const cssVar = `var(--${tokenPath.replace(/\./g, "-")})`;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clipboard && typeof clipboard.writeText === "function") {
      void clipboard.writeText(cssVar).catch(() => undefined);
    }
    setCopiedToken(tokenPath);
    window.setTimeout(() => setCopiedToken((prev) => (prev === tokenPath ? null : prev)), 1400);
  };

  if (loadError && (!snapshot || !flatTokens)) {
    return (
      <div className="dslb-root" data-ds-language-board="true">
        <style>{BOARD_CSS}</style>
        <div className="dslb-error-card" data-murasaki-error="true">
          {t("boardLoadError")}: {loadError}
        </div>
      </div>
    );
  }
  if (!snapshot || !flatTokens) {
    return (
      <div className="dslb-root" data-ds-language-board="true">
        <style>{BOARD_CSS}</style>
        <div className="dslb-empty">{t("boardLoading")}</div>
      </div>
    );
  }

  const perceptual = snapshot.perceptual;
  const manifest = snapshot.manifest;
  const dsName = manifest?.name || props.dsId;
  const sectionTitle: Record<DsLanguageSection, string> = {
    overview: t("designSystemGroup"),
    colors: t("navColors"),
    typography: t("navTypography"),
    spacing: t("navSpacingShape"),
    motion: t("navMotionInteraction"),
  };
  const sectionDescription: Record<DsLanguageSection, string> = {
    overview: manifest?.description || t("tokensIntro"),
    colors: t("tokensIntro"),
    typography: t("tokensIntro"),
    spacing: perceptual?.densityTiers?.regular || t("tokensIntro"),
    motion: perceptual?.motionFeel || t("motionPatternsHint"),
  };

  const overviewPaletteDots = (() => {
    const picked = [...semanticColors, ...primitiveColors]
      .map((token) => token.resolvedValue)
      .filter((value) => /^#|^rgb|^hsl|^oklch/i.test(value));
    const unique = Array.from(new Set(picked)).slice(0, 6);
    return unique.length >= 4
      ? unique
      : ["#0190fe", "#5fc88a", "#e8b000", "#f28a2e", "#f04438", "#a651f0"];
  })();

  const pager = (() => {
    const index = SECTION_ORDER.indexOf(section);
    const previous = index > 0 ? SECTION_ORDER[index - 1] : undefined;
    const next =
      index >= 0 && index < SECTION_ORDER.length - 1 ? SECTION_ORDER[index + 1] : undefined;
    if (!previous && !next) return null;
    return (
      <div className="dslb-pager">
        {previous ? (
          <button
            type="button"
            className="dslb-pager-btn"
            onClick={() => navigateToSection(props.dsId, previous, locale)}
          >
            {svgIcon(ARROW_LEFT_PATH, 14)}
            <span>{sectionTitle[previous]}</span>
          </button>
        ) : (
          <span />
        )}
        {next ? (
          <button
            type="button"
            className="dslb-pager-btn"
            onClick={() => navigateToSection(props.dsId, next, locale)}
          >
            <span>{sectionTitle[next]}</span>
            {svgIcon(ARROW_RIGHT_PATH, 14)}
          </button>
        ) : null}
      </div>
    );
  })();

  const renderColorGroup = (title: string, list: DsFlatTokenItem[]): ReactNode => {
    if (list.length === 0) return null;
    return (
      <SpecSection key={title} title={title}>
        {list.map((token) => (
          <SpecRow
            key={token.path}
            preview={
              <button
                type="button"
                className="dslb-swatch"
                data-ds-token-path={token.path}
                data-ds-token-type="color"
                style={{ backgroundColor: token.resolvedValue }}
                title={token.path}
                aria-label={`${token.path} ${token.resolvedValue}`}
                onClick={() => copyCssVar(token.path)}
              />
            }
            name={token.path.split(".").slice(-2).join(".")}
            sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
            value={token.resolvedValue}
            onCopy={() => copyCssVar(token.path)}
            copied={copiedToken === token.path}
            copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
          />
        ))}
      </SpecSection>
    );
  };

  const renderSectionBody = (): ReactNode => {
    if (section === "overview") {
      const cards: Array<{
        id: DsLanguageSection;
        title: string;
        count: number;
        art: ReactNode;
      }> = [
        {
          id: "colors",
          title: t("navColors"),
          count: colorTokens.length,
          art: (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {overviewPaletteDots.map((hex) => (
                <span key={hex} className="dslb-palette-dot" style={{ backgroundColor: hex }} />
              ))}
            </div>
          ),
        },
        {
          id: "typography",
          title: t("navTypography"),
          count: fontFamilyTokens.length + fontSizeTokens.length,
          art: (
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontSize: 26, fontWeight: 500, color: "var(--dslb-fg)" }}>Aa</span>
              <span style={{ fontSize: 19, fontWeight: 400, color: "var(--dslb-muted)" }}>Aa</span>
            </div>
          ),
        },
        {
          id: "spacing",
          title: t("navSpacingShape"),
          count: spacingTokens.length + radiusTokens.length + shadowTokens.length,
          art: (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {[4, 8, 12, 18].map((width) => (
                <span
                  key={width}
                  style={{
                    width,
                    height: 18,
                    borderRadius: 2,
                    background: "color-mix(in srgb, var(--dslb-fg) 10%, transparent)",
                    boxShadow:
                      "inset 0 0 0 1px color-mix(in srgb, var(--dslb-fg) 22%, transparent)",
                  }}
                />
              ))}
            </div>
          ),
        },
        {
          id: "motion",
          title: t("navMotionInteraction"),
          count: motionTokens.length || 5,
          art: (
            <svg width="40" height="40" viewBox="0 0 36 36" aria-hidden="true">
              <path
                d="M4 32 H32 M4 32 V4"
                stroke="var(--dslb-border-strong)"
                strokeWidth="1.5"
                fill="none"
              />
              <path
                d="M4 32 C 10 4, 15 4, 32 4"
                stroke="var(--dslb-fg)"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          ),
        },
      ];

      const principles = snapshot.foundation?.principles ?? [];
      const assets = snapshot.assets ?? [];
      return (
        <>
          <div className="dslb-tray-grid">
            {cards.map((card) => (
              <button
                key={card.id}
                type="button"
                className="dslb-tray-card"
                data-ds-section-card={card.id}
                onClick={() => navigateToSection(props.dsId, card.id, locale)}
              >
                <div className="dslb-tray-art">{card.art}</div>
                <div className="dslb-tray-footer">
                  <span>{card.title}</span>
                  <span className="dslb-tray-count">{card.count}</span>
                </div>
              </button>
            ))}
          </div>

          {principles.length > 0 ? (
            <SpecSection title={t("navFoundation")}>
              {principles.map((principle, index) => {
                const title =
                  typeof principle === "string"
                    ? principle
                    : principle.title || `Principle ${index + 1}`;
                const statement = typeof principle === "string" ? undefined : principle.statement;
                const specimen = typeof principle === "string" ? undefined : principle.specimen;
                const principleKey =
                  typeof principle === "object" && "id" in principle && principle.id
                    ? principle.id
                    : `${title}-${index}`;
                return (
                  <div className="dslb-principle-row" key={principleKey}>
                    <div className="dslb-principle-title">
                      <span>{title}</span>
                      {specimen ? <span className="dslb-pill">Specimen</span> : null}
                    </div>
                    {statement ? <p className="dslb-principle-statement">{statement}</p> : null}
                    {specimen ? (
                      <SpecimenHost
                        specimen={specimen}
                        dsId={props.dsId}
                        sourceKind={props.sourceKind}
                        basePrefix={props.basePrefix}
                        t={t}
                      />
                    ) : null}
                  </div>
                );
              })}
            </SpecSection>
          ) : null}

          {assets.length > 0 ? (
            <section className="dslb-spec-section">
              <h3 className="dslb-spec-section-title">{t("corePrimitives")}</h3>
              <div className="dslb-spec-list">
                <div className="dslb-component-list">
                  {assets.slice(0, 12).map((asset, index) => (
                    <div
                      className="dslb-component-chip"
                      key={`${asset.collectionId ?? "asset"}:${asset.id ?? index}`}
                    >
                      {asset.name || asset.id || "Asset"}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ) : null}
        </>
      );
    }

    if (section === "colors") {
      return (
        <div className="dslb-spec-section" style={{ gap: 24 }}>
          {renderColorGroup(t("tierSemantic"), semanticColors)}
          {renderColorGroup(t("tierPrimitive"), primitiveColors)}
          {renderColorGroup(t("tierOther"), otherColors)}
          {colorTokens.length === 0 ? (
            <div className="dslb-spec-list">
              <div className="dslb-empty">{t("emptyShort")}</div>
            </div>
          ) : null}
        </div>
      );
    }

    if (section === "typography") {
      const iconSpec = perceptual?.iconography;
      const iconSizes: IconographySizeLike[] =
        iconSpec?.sizes && iconSpec.sizes.length > 0
          ? iconSpec.sizes
          : [
              { size: "14px", usage: t("iconSizeCompact") },
              { size: "16px", usage: t("iconSizeDefault") },
              { size: "20px", usage: t("iconSizeSection") },
            ];
      return (
        <div className="dslb-spec-section" style={{ gap: 24 }}>
          {fontFamilyTokens.length > 0 ? (
            <SpecSection title={t("fontFamilies")}>
              {fontFamilyTokens.map((token) => (
                <SpecRow
                  key={token.path}
                  preview={
                    <span className="dslb-type-sample" style={{ fontFamily: token.resolvedValue }}>
                      Aa
                    </span>
                  }
                  name={token.path.split(".").slice(-1)[0]}
                  sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
                  value={token.resolvedValue}
                  onCopy={() => copyCssVar(token.path)}
                  copied={copiedToken === token.path}
                  copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
                />
              ))}
            </SpecSection>
          ) : null}

          {fontSizeTokens.length > 0 ? (
            <SpecSection title={t("typeScale")}>
              {fontSizeTokens.map((token) => {
                const px = parseLengthToPx(token.resolvedValue);
                const displayPx = Math.min(36, Math.max(11, px ?? 14));
                return (
                  <SpecRow
                    key={token.path}
                    style={{ gridTemplateColumns: "56px minmax(0, 1fr) auto" }}
                    preview={
                      <span className="dslb-size-sample" style={{ fontSize: `${displayPx}px` }}>
                        Aa
                      </span>
                    }
                    name={token.path.split(".").slice(-1)[0]}
                    sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
                    value={px ? `${token.resolvedValue} · ${px}px` : token.resolvedValue}
                    onCopy={() => copyCssVar(token.path)}
                    copied={copiedToken === token.path}
                    copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
                  />
                );
              })}
            </SpecSection>
          ) : null}

          <SpecSection title={t("iconographySpec")}>
            <SpecRow
              preview={svgIcon(SPARKLES_PATH, 16)}
              name={iconSpec?.library || t("iconDefaultLibrary")}
              sub={t("iconographySpec")}
              value={`${iconSpec?.strokeWidth ?? "1.75px"} ${t("iconStrokeUnit")}`}
            />
            {iconSizes.map((sizeSpec) => {
              const px = parseLengthToPx(sizeSpec.size) ?? 16;
              return (
                <SpecRow
                  key={sizeSpec.size}
                  preview={svgIcon(LAYERS_PATH, Math.min(24, px))}
                  name={`Icon ${sizeSpec.size}`}
                  sub={sizeSpec.usage}
                  value={sizeSpec.size}
                />
              );
            })}
          </SpecSection>
        </div>
      );
    }

    if (section === "spacing") {
      const controlHeights: ControlHeightLike[] =
        perceptual?.controlHeights && perceptual.controlHeights.length > 0
          ? perceptual.controlHeights
          : [
              { name: t("controlSmall"), value: "28px", usage: t("controlSmallUsage") },
              { name: t("controlMedium"), value: "36px", usage: t("controlMediumUsage") },
              { name: t("controlLarge"), value: "44px", usage: t("controlLargeUsage") },
            ];
      const layers: LayerLike[] =
        perceptual?.layers && perceptual.layers.length > 0
          ? perceptual.layers
          : [
              { name: t("layerBase"), level: 0, mechanism: "z-0", usage: t("layerBaseUsage") },
              { name: t("layerSticky"), level: 1, mechanism: "z-10", usage: t("layerStickyUsage") },
              {
                name: t("layerPopover"),
                level: 2,
                mechanism: "z-30",
                usage: t("layerPopoverUsage"),
              },
              { name: t("layerModal"), level: 3, mechanism: "z-50", usage: t("layerModalUsage") },
            ];
      return (
        <div className="dslb-spec-section" style={{ gap: 24 }}>
          {spacingTokens.length > 0 ? (
            <SpecSection title={t("spacingScale")} note={perceptual?.densityTiers?.regular}>
              {spacingTokens.map((token) => {
                const px = parseLengthToPx(token.resolvedValue) ?? 8;
                return (
                  <SpecRow
                    key={token.path}
                    preview={
                      <span
                        className="dslb-space-bar"
                        style={{ width: `${Math.min(34, Math.max(3, px))}px` }}
                      />
                    }
                    name={token.resolvedValue}
                    sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
                    value={token.path.split(".").slice(-1)[0]}
                    onCopy={() => copyCssVar(token.path)}
                    copied={copiedToken === token.path}
                    copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
                  />
                );
              })}
            </SpecSection>
          ) : null}

          <SpecSection title={t("controlHeights")}>
            {controlHeights.map((height) => {
              const px = parseLengthToPx(height.value) ?? 32;
              return (
                <SpecRow
                  key={height.name}
                  preview={
                    <span
                      className="dslb-control-sample"
                      style={{ height: `${Math.min(32, Math.max(14, Math.round(px * 0.65)))}px` }}
                    />
                  }
                  name={height.name}
                  sub={height.usage}
                  value={height.value}
                />
              );
            })}
          </SpecSection>

          {radiusTokens.length > 0 ? (
            <SpecSection title={t("radiusSpec")}>
              {radiusTokens.map((token) => (
                <SpecRow
                  key={token.path}
                  preview={
                    <span
                      className="dslb-radius-sample"
                      style={{ borderTopLeftRadius: token.resolvedValue }}
                    />
                  }
                  name={token.path.split(".").slice(-1)[0]}
                  sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
                  value={token.resolvedValue}
                  onCopy={() => copyCssVar(token.path)}
                  copied={copiedToken === token.path}
                  copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
                />
              ))}
            </SpecSection>
          ) : null}

          {shadowTokens.length > 0 ? (
            <SpecSection title={t("shadowsSpec")}>
              {shadowTokens.map((token) => (
                <SpecRow
                  key={token.path}
                  preview={
                    <span
                      className="dslb-shadow-sample"
                      style={{ boxShadow: token.resolvedValue }}
                    />
                  }
                  name={token.path.split(".").slice(-1)[0]}
                  sub={<code className="dslb-code">--{token.path.replace(/\./g, "-")}</code>}
                  value={token.resolvedValue}
                  onCopy={() => copyCssVar(token.path)}
                  copied={copiedToken === token.path}
                  copyTitle={copiedToken === token.path ? t("copied") : t("copyToken")}
                />
              ))}
            </SpecSection>
          ) : null}

          <SpecSection title={t("layersSpec")}>
            {layers.map((layer) => (
              <SpecRow
                key={layer.name}
                preview={
                  <span className="dslb-layer-stack">
                    {[0, 1, 2, 3].map((slot) => {
                      const active = 3 - slot === Math.min(3, layer.level);
                      return (
                        <i
                          key={slot}
                          className={
                            active ? "dslb-layer-bar dslb-layer-bar-active" : "dslb-layer-bar"
                          }
                          style={{ top: slot * 7 }}
                        />
                      );
                    })}
                  </span>
                }
                name={layer.name}
                sub={layer.usage}
                value={layer.mechanism}
              />
            ))}
          </SpecSection>
        </div>
      );
    }

    const motionSpec = perceptual?.motionSpec;
    const focusSpec = perceptual?.focus;
    const easings: MotionEasingLike[] =
      motionSpec?.easings && motionSpec.easings.length > 0
        ? motionSpec.easings
        : [
            {
              name: t("easeOutName"),
              value: "cubic-bezier(0.22, 1, 0.36, 1)",
              usage: t("easeOutUsage"),
            },
            {
              name: t("springPopName"),
              value: "cubic-bezier(0.34, 1.56, 0.64, 1)",
              usage: t("springPopUsage"),
            },
          ];
    const durations: MotionDurationLike[] =
      motionSpec?.durations && motionSpec.durations.length > 0
        ? motionSpec.durations
        : [
            { name: t("durationFast"), ms: 120, usage: t("durationFastUsage") },
            { name: t("durationNormal"), ms: 200, usage: t("durationNormalUsage") },
            { name: t("durationSlow"), ms: 320, usage: t("durationSlowUsage") },
          ];
    const patterns: MotionPatternLike[] =
      motionSpec?.patterns && motionSpec.patterns.length > 0
        ? motionSpec.patterns
        : [
            {
              name: t("patternRiseName"),
              kind: "rise",
              property: "transform, opacity",
              usage: t("patternRiseUsage"),
            },
            {
              name: t("patternPopName"),
              kind: "pop",
              property: "transform",
              usage: t("patternPopUsage"),
            },
            {
              name: t("patternGlideName"),
              kind: "glide",
              property: "transform",
              usage: t("patternGlideUsage"),
            },
            {
              name: t("patternSheenName"),
              kind: "sheen",
              property: "transform",
              usage: t("patternSheenUsage"),
            },
          ];
    const interactionStates = perceptual?.interactionStates ?? [];

    return (
      <div className="dslb-spec-section" style={{ gap: 24 }}>
        <SpecSection title={t("motionEasings")} note={motionSpec?.reducedMotionRule}>
          {easings.map((easing) => (
            <SpecRow
              key={easing.name}
              preview={
                <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                  <path
                    d="M3 29 H29 M3 29 V3"
                    stroke="var(--dslb-border-strong)"
                    strokeWidth="1.5"
                    fill="none"
                  />
                  <path
                    d={
                      easing.name.toLowerCase().includes("spring")
                        ? "M3 29 C 10 2, 16 0, 29 5"
                        : "M3 29 C 9 4, 14 3, 29 3"
                    }
                    stroke="var(--dslb-fg)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
              }
              name={easing.name}
              sub={easing.usage}
              value={easing.value}
            />
          ))}
        </SpecSection>

        <SpecSection title={t("motionDurations")} note={t("motionPatternsHint")}>
          {durations.map((duration) => {
            const key = `dur:${duration.name}`;
            const isHover = hoveredMotion === key;
            return (
              <button
                key={duration.name}
                type="button"
                className="dslb-spec-row"
                style={{
                  border: "none",
                  borderBottom: "1px solid var(--dslb-border)",
                  background: "transparent",
                  width: "100%",
                  textAlign: "left",
                  font: "inherit",
                  color: "inherit",
                  cursor: "pointer",
                }}
                onMouseEnter={() => setHoveredMotion(key)}
                onMouseLeave={() => setHoveredMotion(null)}
                onFocus={() => setHoveredMotion(key)}
                onBlur={() => setHoveredMotion(null)}
              >
                <div className="dslb-row-preview">
                  <div className="dslb-motion-track">
                    <span
                      className="dslb-motion-fill"
                      style={{
                        transitionDuration: `${duration.ms}ms`,
                        transform: isHover ? "scaleX(1)" : "scaleX(0.18)",
                      }}
                    />
                  </div>
                </div>
                <div className="dslb-row-body">
                  <div className="dslb-row-name">{duration.name}</div>
                  <div className="dslb-row-sub">{duration.usage}</div>
                </div>
                <span className="dslb-row-value">{duration.ms}ms</span>
              </button>
            );
          })}
        </SpecSection>

        <SpecSection title={t("motionPatterns")} note={t("motionPatternsHint")}>
          {patterns.map((pattern, index) => {
            const key = `beh:${pattern.name}:${index}`;
            const isHover = hoveredMotion === key;
            const kind = (pattern.kind || "rise").toLowerCase();
            return (
              <div className="dslb-pattern-card" key={key} data-ds-motion-pattern={pattern.name}>
                <button
                  type="button"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "44px minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: 12,
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    textAlign: "left",
                    font: "inherit",
                    color: "inherit",
                    cursor: "pointer",
                  }}
                  onMouseEnter={() => setHoveredMotion(key)}
                  onMouseLeave={() => setHoveredMotion(null)}
                  onFocus={() => setHoveredMotion(key)}
                  onBlur={() => setHoveredMotion(null)}
                >
                  <div className="dslb-row-preview">
                    <div
                      style={{
                        display: "grid",
                        placeItems: "center",
                        width: 32,
                        height: 32,
                        borderRadius: 8,
                        background: "color-mix(in srgb, var(--dslb-fg) 5%, transparent)",
                        overflow: "hidden",
                      }}
                    >
                      <i
                        className={
                          kind === "sheen"
                            ? `dslb-motion-fill ${isHover ? "dslb-motion-play-sheen" : ""}`
                            : `dslb-layer-bar-active ${isHover ? `dslb-motion-play-${kind}` : ""}`
                        }
                        style={
                          kind === "sheen"
                            ? {
                                position: "relative",
                                width: 24,
                                height: 8,
                                borderRadius: 3,
                                background: "var(--dslb-border)",
                              }
                            : { position: "relative", width: 14, height: 14, borderRadius: 4 }
                        }
                      />
                    </div>
                  </div>
                  <div className="dslb-row-body">
                    <div className="dslb-row-name">{pattern.name}</div>
                    <div className="dslb-row-sub">{pattern.usage}</div>
                  </div>
                  <span className="dslb-row-value">{pattern.property || t("patternFallback")}</span>
                </button>
                {pattern.specimen ? (
                  <SpecimenHost
                    specimen={pattern.specimen}
                    dsId={props.dsId}
                    sourceKind={props.sourceKind}
                    basePrefix={props.basePrefix}
                    t={t}
                  />
                ) : null}
              </div>
            );
          })}
        </SpecSection>

        {interactionStates.length > 0 ? (
          <SpecSection title={t("interactionStates")}>
            {interactionStates.map((item) => (
              <div className="dslb-pattern-card" key={`${item.state}-${item.rule}`}>
                <div className="dslb-pattern-head">
                  <div className="dslb-pattern-meta">
                    <div className="dslb-row-name">{item.state}</div>
                    <div className="dslb-row-sub">{item.rule}</div>
                  </div>
                </div>
                {item.specimen ? (
                  <SpecimenHost
                    specimen={item.specimen}
                    dsId={props.dsId}
                    sourceKind={props.sourceKind}
                    basePrefix={props.basePrefix}
                    t={t}
                  />
                ) : null}
              </div>
            ))}
          </SpecSection>
        ) : null}

        <SpecSection title={t("focusSpec")} note={focusSpec?.textFieldRule}>
          <SpecRow
            preview={
              <span
                style={{
                  display: "block",
                  width: 30,
                  height: 20,
                  borderRadius: 6,
                  background: "var(--dslb-surface)",
                  boxShadow: "0 0 0 1px var(--dslb-border-strong)",
                  outline: "2px solid var(--dslb-accent)",
                  outlineOffset: 2,
                }}
              />
            }
            name={t("focusOutside")}
            sub={t("focusTextField")}
            value={`${focusSpec?.ringWidth ?? "2px"} / ${focusSpec?.offset ?? "2px"}`}
          />
        </SpecSection>
      </div>
    );
  };

  return (
    <div
      className="dslb-root"
      data-ds-language-board="true"
      data-ds-id={props.dsId}
      data-ds-section={section}
      data-ds-locale={locale}
      data-ds-source-kind={props.sourceKind ?? "local"}
    >
      <style>{BOARD_CSS}</style>
      <div className="dslb-inner">
        <header className="dslb-header">
          <div className="dslb-eyebrow">{dsName}</div>
          <h2 className="dslb-title" data-ds-section-title={section}>
            {sectionTitle[section]}
          </h2>
          <p className="dslb-subtitle">{sectionDescription[section]}</p>
        </header>
        {renderSectionBody()}
        {pager}
      </div>
    </div>
  );
}
