import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  LayersIcon,
  SparklesIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type {
  DesignSystemSnapshot,
  ResolvedComponentItem,
  ResolvedTokenSourceInfo,
} from "../../../../shared/ipc-types";
import type { DsFoundationSection, DsNavTarget } from "./ds-types";

export interface FlatTokenItem {
  path: string;
  tier: "primitive" | "semantic" | "component" | "other";
  type: string;
  rawValue: string;
  resolvedValue: string;
}

export function flattenAndResolveTokens(tokens: Record<string, unknown>): FlatTokenItem[] {
  const flatMap = new Map<string, { type: string; value: unknown }>();

  function walk(node: Record<string, unknown>, prefix: string) {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$") || typeof v !== "object" || v === null || Array.isArray(v)) {
        continue;
      }
      const rec = v as Record<string, unknown>;
      const nextPath = prefix ? `${prefix}.${k}` : k;
      if ("$value" in rec) {
        flatMap.set(nextPath, { type: String(rec.$type ?? "unknown"), value: rec.$value });
      } else {
        walk(rec, nextPath);
      }
    }
  }

  walk(tokens, "");

  const resolveValue = (val: unknown, depth = 0): string => {
    const str = typeof val === "string" ? val : JSON.stringify(val);
    if (depth > 8) return str;
    const match = /^\{([a-zA-Z0-9_.-]+)\}$/.exec(str.trim());
    if (match?.[1]) {
      const target = flatMap.get(match[1]);
      if (target) return resolveValue(target.value, depth + 1);
    }
    return str;
  };

  return Array.from(flatMap.entries()).map(([tokenPath, entry]) => {
    const tier = tokenPath.startsWith("primitive.")
      ? "primitive"
      : tokenPath.startsWith("semantic.")
        ? "semantic"
        : tokenPath.startsWith("component.")
          ? "component"
          : "other";
    const rawValue = typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value);
    return {
      path: tokenPath,
      tier,
      type: entry.type,
      rawValue,
      resolvedValue: resolveValue(entry.value),
    };
  });
}

function parseLengthToPx(val: string): number | null {
  const s = val.trim().toLowerCase();
  const pxMatch = /^(\d+(?:\.\d+)?)px$/.exec(s);
  if (pxMatch) return Number(pxMatch[1]);
  const remMatch = /^(\d+(?:\.\d+)?)(?:rem|em)$/.exec(s);
  if (remMatch) return Math.round(Number(remMatch[1]) * 16);
  return null;
}

const SECTION_ORDER: DsFoundationSection[] = [
  "overview",
  "colors",
  "typography",
  "spacing",
  "motion",
];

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
    <section className="flex flex-col">
      <h3 className="mb-2 ml-0.5 text-[13px] font-medium text-muted-foreground">{title}</h3>
      {note && (
        <p className="-mt-0.5 mb-2.5 ml-0.5 max-w-[600px] text-[13px] leading-[19px] text-muted-foreground/90">
          {note}
        </p>
      )}
      <div className="studio-spec-list">{children}</div>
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
  className,
}: {
  preview: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  value?: string;
  onCopy?: () => void;
  copied?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "studio-spec-row group grid min-h-[56px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 py-2 pr-3 pl-2.5",
        className,
      )}
    >
      <div className="grid min-h-10 place-items-center">{preview}</div>
      <div className="grid min-w-0 gap-0.5">
        <div className="truncate text-[13.5px] font-medium text-foreground">{name}</div>
        {sub && <div className="truncate text-[12px] text-muted-foreground">{sub}</div>}
      </div>
      {value && (
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            title={value}
            className="max-w-[220px] truncate text-right font-mono text-[12px] text-muted-foreground tabular-nums"
          >
            {value}
          </span>
          {onCopy && (
            <button
              type="button"
              onClick={onCopy}
              aria-label="Copy token"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-all hover:bg-accent hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
            >
              {copied ? (
                <CheckIcon className="size-3.5 text-live" />
              ) : (
                <CopyIcon className="size-3.5" />
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SectionPager({
  current,
  labels,
  onNavigate,
}: {
  current: DsFoundationSection;
  labels: Record<DsFoundationSection, string>;
  onNavigate: (target: DsNavTarget) => void;
}) {
  const idx = SECTION_ORDER.indexOf(current);
  const prev = idx > 0 ? SECTION_ORDER[idx - 1] : null;
  const next = idx >= 0 && idx < SECTION_ORDER.length - 1 ? SECTION_ORDER[idx + 1] : null;

  return (
    <div className="mt-10 flex items-center justify-between pt-2">
      {prev ? (
        <button
          type="button"
          onClick={() => onNavigate({ kind: "foundation", section: prev })}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5" />
          <span>{labels[prev]}</span>
        </button>
      ) : (
        <span />
      )}
      {next && (
        <button
          type="button"
          onClick={() => onNavigate({ kind: "foundation", section: next })}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <span>{labels[next]}</span>
          <ArrowRightIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

interface DsFoundationPagesProps {
  section: DsFoundationSection;
  snapshot: DesignSystemSnapshot;
  flatTokens: FlatTokenItem[];
  tokenSources: Record<string, ResolvedTokenSourceInfo>;
  showSourceBadges: boolean;
  components: ResolvedComponentItem[];
  onNavigate?: (target: DsNavTarget) => void;
  onOpenExport?: () => void;
  hideNavigation?: boolean;
}

export function DsFoundationPages({
  section,
  snapshot,
  flatTokens,
  components,
  onNavigate,
  hideNavigation = false,
}: DsFoundationPagesProps) {
  const { t } = useI18n();
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [hoveredMotion, setHoveredMotion] = useState<string | null>(null);
  const handleNav = (target: DsNavTarget) => {
    if (hideNavigation || !onNavigate) return;
    onNavigate(target);
  };

  const sectionLabels: Record<DsFoundationSection, string> = {
    overview: t("ds.navOverview"),
    colors: t("ds.navColors"),
    typography: t("ds.navTypography"),
    spacing: t("ds.navSpacingShape"),
    motion: t("ds.navMotionInteraction"),
  };

  const copyCssVar = (tokenPath: string) => {
    const cssVar = `var(--${tokenPath.replace(/\./g, "-")})`;
    void navigator.clipboard.writeText(cssVar).catch(() => undefined);
    setCopiedToken(tokenPath);
    window.setTimeout(() => setCopiedToken((prev) => (prev === tokenPath ? null : prev)), 1400);
  };

  const colorTokens = useMemo(() => flatTokens.filter((tk) => tk.type === "color"), [flatTokens]);
  const semanticColors = useMemo(
    () => colorTokens.filter((tk) => tk.tier === "semantic"),
    [colorTokens],
  );
  const primitiveColors = useMemo(
    () => colorTokens.filter((tk) => tk.tier === "primitive"),
    [colorTokens],
  );
  const otherColors = useMemo(
    () => colorTokens.filter((tk) => tk.tier !== "semantic" && tk.tier !== "primitive"),
    [colorTokens],
  );

  const fontFamilyTokens = useMemo(
    () => flatTokens.filter((tk) => tk.type === "fontFamily" || tk.path.includes("font.family")),
    [flatTokens],
  );
  const fontSizeTokens = useMemo(
    () => flatTokens.filter((tk) => tk.path.includes("font.size") || tk.path.includes("fontSize")),
    [flatTokens],
  );
  const spacingTokens = useMemo(
    () => flatTokens.filter((tk) => tk.path.includes("space") || tk.path.includes("spacing")),
    [flatTokens],
  );
  const radiusTokens = useMemo(
    () => flatTokens.filter((tk) => tk.path.includes("radius")),
    [flatTokens],
  );
  const shadowTokens = useMemo(
    () => flatTokens.filter((tk) => tk.type === "shadow" || tk.path.includes("shadow")),
    [flatTokens],
  );
  const motionTokens = useMemo(
    () =>
      flatTokens.filter(
        (tk) =>
          tk.type === "duration" ||
          tk.type === "cubicBezier" ||
          tk.path.includes("motion") ||
          tk.path.includes("duration") ||
          tk.path.includes("ease"),
      ),
    [flatTokens],
  );

  const perceptual = snapshot.perceptual;
  const overviewPaletteDots = useMemo(() => {
    const picked = [...semanticColors, ...primitiveColors]
      .map((c) => c.resolvedValue)
      .filter((v) => /^#|^rgb|^hsl|^oklch/i.test(v));
    const unique = Array.from(new Set(picked)).slice(0, 6);
    return unique.length >= 4
      ? unique
      : ["#0190fe", "#5fc88a", "#e8b000", "#f28a2e", "#f04438", "#a651f0"];
  }, [semanticColors, primitiveColors]);

  if (section === "overview") {
    const overviewCards: Array<{
      id: DsFoundationSection;
      title: string;
      count: number;
      art: ReactNode;
    }> = [
      {
        id: "colors",
        title: t("ds.navColors"),
        count: colorTokens.length,
        art: (
          <div className="flex items-center gap-1.5">
            {overviewPaletteDots.map((hex) => (
              <span
                key={hex}
                style={{ backgroundColor: hex }}
                className="size-[18px] rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)]"
              />
            ))}
          </div>
        ),
      },
      {
        id: "typography",
        title: t("ds.navTypography"),
        count: fontFamilyTokens.length + fontSizeTokens.length,
        art: (
          <div className="flex items-baseline gap-1.5 tracking-[-0.02em]">
            <span className="text-[26px] font-medium text-foreground">Aa</span>
            <span className="text-[19px] font-normal text-muted-foreground">Aa</span>
          </div>
        ),
      },
      {
        id: "spacing",
        title: t("ds.navSpacingShape"),
        count: spacingTokens.length + radiusTokens.length + shadowTokens.length,
        art: (
          <div className="flex items-center gap-1.5">
            {[4, 8, 12, 18].map((w) => (
              <span
                key={w}
                style={{ width: w }}
                className="h-[18px] rounded-[2px] bg-foreground/[0.07] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_22%,transparent)]"
              />
            ))}
          </div>
        ),
      },
      {
        id: "motion",
        title: t("ds.navMotionInteraction"),
        count: motionTokens.length || 5,
        art: (
          <svg viewBox="0 0 36 36" className="size-10 overflow-visible" aria-hidden="true">
            <path
              d="M4 32 H32 M4 32 V4"
              stroke="var(--card-stroke)"
              strokeWidth="1.5"
              fill="none"
            />
            <path
              d="M4 32 C 10 4, 15 4, 32 4"
              stroke="var(--foreground)"
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        ),
      },
    ];

    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col pt-4 pb-16">
        <div className="mb-7">
          <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
            {t("ds.designSystemGroup")}
          </h2>
          <p className="mt-1 text-[14px] text-muted-foreground">
            {snapshot.manifest.description || t("ds.tokensIntro")}
          </p>
        </div>

        {/* Two-layer Tray Overview Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          {overviewCards.map((card) =>
            hideNavigation ? (
              <div key={card.id} className="studio-tray-card grid text-left">
                <div className="grid h-[92px] place-items-center">{card.art}</div>
                <div className="studio-tray-card-footer flex items-center justify-between px-2.5 py-2 text-[13px] font-medium text-foreground">
                  <span className="truncate">{card.title}</span>
                  <span className="font-normal text-muted-foreground/70 tabular-nums">
                    {card.count}
                  </span>
                </div>
              </div>
            ) : (
              <button
                key={card.id}
                type="button"
                onClick={() => handleNav({ kind: "foundation", section: card.id })}
                className="studio-tray-card group grid text-left transition-transform active:scale-[0.99]"
              >
                <div className="grid h-[92px] place-items-center">{card.art}</div>
                <div className="studio-tray-card-footer flex items-center justify-between px-2.5 py-2 text-[13px] font-medium text-foreground">
                  <span className="truncate">{card.title}</span>
                  <span className="font-normal text-muted-foreground/70 tabular-nums">
                    {card.count}
                  </span>
                </div>
              </button>
            ),
          )}
        </div>

        {/* Principles (if authored) */}
        {snapshot.foundation.principles.length > 0 && (
          <div className="mt-8">
            <SpecSection title={t("ds.navFoundation")}>
              {snapshot.foundation.principles.map((p) => {
                const title = typeof p === "string" ? p : p.title;
                const desc = typeof p === "string" ? undefined : p.statement;
                const hasSpecimen = typeof p !== "string" && Boolean(p.specimen);
                return (
                  <div key={title} className="studio-spec-row flex flex-col gap-1 px-3.5 py-3">
                    <div className="flex items-center gap-2 text-[13.5px] font-medium text-foreground">
                      <span>{title}</span>
                      {hasSpecimen && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          Specimen
                        </span>
                      )}
                    </div>
                    {desc && (
                      <p className="text-[12.5px] leading-relaxed text-muted-foreground">{desc}</p>
                    )}
                  </div>
                );
              })}
            </SpecSection>
          </div>
        )}

        {/* Quick Primitives Links (hidden in canvas mode per D17) */}
        {!hideNavigation && components.length > 0 && (
          <div className="mt-8">
            <h3 className="mb-2 ml-0.5 text-[13px] font-medium text-muted-foreground">
              {t("ds.corePrimitives")}
            </h3>
            <div className="studio-spec-list grid grid-cols-1 gap-0.5 sm:grid-cols-2">
              {components.slice(0, 12).map((comp) => (
                <button
                  key={`${comp.sourceId}::${comp.id}`}
                  type="button"
                  onClick={() =>
                    handleNav({
                      kind: "asset",
                      module: "components",
                      sourceId: comp.sourceId,
                      id: comp.id,
                    })
                  }
                  className="group flex h-9 items-center justify-between rounded-lg px-3 text-[13.5px] text-foreground transition-colors hover:bg-row-stripe"
                >
                  <span className="truncate">{comp.name}</span>
                  <ArrowRightIcon className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                </button>
              ))}
            </div>
          </div>
        )}

        {!hideNavigation && onNavigate && (
          <SectionPager current="overview" labels={sectionLabels} onNavigate={onNavigate} />
        )}
      </div>
    );
  }

  if (section === "colors") {
    const renderColorGroup = (title: string, note: string, list: FlatTokenItem[]) => {
      if (list.length === 0) return null;
      return (
        <SpecSection title={title} note={note}>
          {list.map((tk) => (
            <SpecRow
              key={tk.path}
              preview={
                <span
                  style={{ backgroundColor: tk.resolvedValue }}
                  className="size-8 rounded-lg shadow-[inset_0_0_0_1px_var(--card-stroke)]"
                />
              }
              name={tk.path.split(".").slice(-2).join(".")}
              sub={<code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>}
              value={tk.resolvedValue}
              onCopy={() => copyCssVar(tk.path)}
              copied={copiedToken === tk.path}
            />
          ))}
        </SpecSection>
      );
    };

    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col pt-4 pb-16">
        <div className="mb-7">
          <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
            {t("ds.navColors")}
          </h2>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("ds.tokensIntro")}</p>
        </div>

        <div className="flex flex-col gap-6">
          {renderColorGroup(t("ds.tierSemantic"), "", semanticColors)}
          {renderColorGroup(t("ds.colorGroupPrimitive"), "", primitiveColors)}
          {renderColorGroup(t("ds.tierOther"), "", otherColors)}
          {colorTokens.length === 0 && (
            <div className="studio-spec-list px-4 py-10 text-center text-[13px] text-muted-foreground">
              {t("ds.emptyShort")}
            </div>
          )}
        </div>

        {!hideNavigation && onNavigate && (
          <SectionPager current="colors" labels={sectionLabels} onNavigate={onNavigate} />
        )}
      </div>
    );
  }

  if (section === "typography") {
    const iconSpec = perceptual?.iconography;
    const iconSizes =
      iconSpec && iconSpec.sizes.length > 0
        ? iconSpec.sizes
        : [
            { size: "14px", usage: "Compact indicators and badges" },
            { size: "16px", usage: "Default UI controls and navigation" },
            { size: "20px", usage: "Section headers and empty states" },
          ];
    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col pt-4 pb-16">
        <div className="mb-7">
          <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
            {t("ds.navTypography")}
          </h2>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("ds.tokensIntro")}</p>
        </div>

        <div className="flex flex-col gap-6">
          {fontFamilyTokens.length > 0 && (
            <SpecSection title={t("ds.fontFamilies")}>
              {fontFamilyTokens.map((tk) => (
                <SpecRow
                  key={tk.path}
                  preview={
                    <span
                      style={{ fontFamily: tk.resolvedValue }}
                      className="text-[20px] font-medium tracking-[-0.02em] text-foreground"
                    >
                      Aa
                    </span>
                  }
                  name={tk.path.split(".").slice(-1)[0]}
                  sub={
                    <code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>
                  }
                  value={tk.resolvedValue}
                  onCopy={() => copyCssVar(tk.path)}
                  copied={copiedToken === tk.path}
                />
              ))}
            </SpecSection>
          )}

          {fontSizeTokens.length > 0 && (
            <SpecSection title={t("ds.typeScale")}>
              {fontSizeTokens.map((tk) => {
                const px = parseLengthToPx(tk.resolvedValue);
                const displayPx = Math.min(36, Math.max(11, px ?? 14));
                return (
                  <SpecRow
                    key={tk.path}
                    className="grid-cols-[56px_minmax(0,1fr)_auto]"
                    preview={
                      <span
                        style={{ fontSize: `${displayPx}px`, lineHeight: 1 }}
                        className="font-medium tracking-[-0.02em] text-foreground"
                      >
                        Aa
                      </span>
                    }
                    name={tk.path.split(".").slice(-1)[0]}
                    sub={
                      <code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>
                    }
                    value={px ? `${tk.resolvedValue} · ${px}px` : tk.resolvedValue}
                    onCopy={() => copyCssVar(tk.path)}
                    copied={copiedToken === tk.path}
                  />
                );
              })}
            </SpecSection>
          )}

          <SpecSection title={t("ds.iconographySpec")}>
            <SpecRow
              preview={<SparklesIcon className="size-4 text-foreground" />}
              name={iconSpec?.library ?? "Lucide Icons"}
              sub={t("ds.iconographySpec")}
              value={`${iconSpec?.strokeWidth ?? "1.75px"} stroke`}
            />
            {iconSizes.map((sz) => {
              const px = parseLengthToPx(sz.size) ?? 16;
              return (
                <SpecRow
                  key={sz.size}
                  preview={
                    <LayersIcon
                      style={{ width: Math.min(24, px), height: Math.min(24, px) }}
                      className="text-foreground"
                    />
                  }
                  name={`Icon ${sz.size}`}
                  sub={sz.usage}
                  value={sz.size}
                />
              );
            })}
          </SpecSection>
        </div>

        {!hideNavigation && onNavigate && (
          <SectionPager current="typography" labels={sectionLabels} onNavigate={onNavigate} />
        )}
      </div>
    );
  }

  if (section === "spacing") {
    const controlHeights =
      perceptual?.controlHeights && perceptual.controlHeights.length > 0
        ? perceptual.controlHeights
        : [
            { name: "Small", value: "28px", usage: "Toolbars, chips, compact controls" },
            { name: "Medium", value: "36px", usage: "Default button and input" },
            { name: "Large", value: "44px", usage: "Forms and prominent actions" },
          ];
    const layers =
      perceptual?.layers && perceptual.layers.length > 0
        ? perceptual.layers
        : [
            {
              name: "Base",
              level: 0,
              mechanism: "z-0",
              usage: "Page background and primary content",
            },
            { name: "Sticky", level: 1, mechanism: "z-10", usage: "Headers and sticky bars" },
            {
              name: "Popover",
              level: 2,
              mechanism: "z-30",
              usage: "Menus, tooltips and dropdowns",
            },
            { name: "Modal", level: 3, mechanism: "z-50", usage: "Dialogs and drawers" },
          ];

    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col pt-4 pb-16">
        <div className="mb-7">
          <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
            {t("ds.navSpacingShape")}
          </h2>
          <p className="mt-1 text-[14px] text-muted-foreground">
            {perceptual?.densityTiers?.regular || t("ds.tokensIntro")}
          </p>
        </div>

        <div className="flex flex-col gap-6">
          {spacingTokens.length > 0 && (
            <SpecSection title={t("ds.spacingScale")} note={perceptual?.densityTiers?.regular}>
              {spacingTokens.map((tk) => {
                const px = parseLengthToPx(tk.resolvedValue) ?? 8;
                return (
                  <SpecRow
                    key={tk.path}
                    preview={
                      <span
                        style={{ width: `${Math.min(34, Math.max(3, px))}px` }}
                        className="h-5 rounded-[2px] bg-foreground/[0.07] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_22%,transparent)]"
                      />
                    }
                    name={tk.resolvedValue}
                    sub={
                      <code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>
                    }
                    value={tk.path.split(".").slice(-1)[0]}
                    onCopy={() => copyCssVar(tk.path)}
                    copied={copiedToken === tk.path}
                  />
                );
              })}
            </SpecSection>
          )}

          <SpecSection title={t("ds.controlHeights")}>
            {controlHeights.map((ch) => {
              const px = parseLengthToPx(ch.value) ?? 32;
              return (
                <SpecRow
                  key={ch.name}
                  preview={
                    <span
                      style={{ height: `${Math.min(32, Math.max(14, Math.round(px * 0.65)))}px` }}
                      className="w-[30px] rounded-[5px] bg-card shadow-[0_0_0_1px_var(--card-stroke),0_1px_2px_rgba(0,0,0,0.05)]"
                    />
                  }
                  name={ch.name}
                  sub={ch.usage}
                  value={ch.value}
                />
              );
            })}
          </SpecSection>

          {radiusTokens.length > 0 && (
            <SpecSection title={t("ds.radiusSpec")}>
              {radiusTokens.map((tk) => (
                <SpecRow
                  key={tk.path}
                  preview={
                    <span
                      style={{ borderTopLeftRadius: tk.resolvedValue }}
                      className="mt-2.5 ml-2.5 block size-7 border-t-2 border-l-2 border-foreground/30"
                    />
                  }
                  name={tk.path.split(".").slice(-1)[0]}
                  sub={
                    <code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>
                  }
                  value={tk.resolvedValue}
                  onCopy={() => copyCssVar(tk.path)}
                  copied={copiedToken === tk.path}
                />
              ))}
            </SpecSection>
          )}

          {shadowTokens.length > 0 && (
            <SpecSection title={t("ds.shadowsSpec")}>
              {shadowTokens.map((tk) => (
                <SpecRow
                  key={tk.path}
                  preview={
                    <span
                      style={{ boxShadow: tk.resolvedValue }}
                      className="h-6 w-[30px] rounded-[7px] bg-card"
                    />
                  }
                  name={tk.path.split(".").slice(-1)[0]}
                  sub={
                    <code className="font-mono text-[12px]">--{tk.path.replace(/\./g, "-")}</code>
                  }
                  value={tk.resolvedValue}
                  onCopy={() => copyCssVar(tk.path)}
                  copied={copiedToken === tk.path}
                />
              ))}
            </SpecSection>
          )}

          <SpecSection title={t("ds.layersSpec")}>
            {layers.map((layer) => (
              <SpecRow
                key={layer.name}
                preview={
                  <span className="relative block size-[30px]">
                    {[0, 1, 2, 3].map((slot) => {
                      const active = 3 - slot === Math.min(3, layer.level);
                      return (
                        <i
                          key={slot}
                          style={{ top: slot * 7 }}
                          className={cn(
                            "absolute left-[3px] h-1.5 w-6 rounded-[2px]",
                            active
                              ? "bg-foreground"
                              : "bg-card shadow-[0_0_0_1px_var(--card-stroke)]",
                          )}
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

        {!hideNavigation && onNavigate && (
          <SectionPager current="spacing" labels={sectionLabels} onNavigate={onNavigate} />
        )}
      </div>
    );
  }

  // Motion & Interaction
  const motionSpec = perceptual?.motionSpec;
  const focusSpec = perceptual?.focus;

  const easings =
    motionSpec && motionSpec.easings.length > 0
      ? motionSpec.easings
      : [
          {
            name: "Ease out",
            value: "cubic-bezier(0.22, 1, 0.36, 1)",
            usage: "Default for enters, drawers, cards and panel transitions",
          },
          {
            name: "Spring pop",
            value: "cubic-bezier(0.34, 1.56, 0.64, 1)",
            usage: "Compact micro-feedback like toggles and checkmarks",
          },
        ];
  const durations =
    motionSpec && motionSpec.durations.length > 0
      ? motionSpec.durations
      : [
          { name: "Fast", ms: 120, usage: "Hover states, active press and focus rings" },
          { name: "Normal", ms: 200, usage: "Popovers, cards, accordions and tabs" },
          { name: "Slow", ms: 320, usage: "Dialogs, sheets and layout morphs" },
        ];
  const behaviors = [
    {
      id: "rise",
      name: "Rise in",
      sub: "New messages, cards and floating panels settle upward into place",
      value: "200ms",
      playClass: "dsx-play-rise",
    },
    {
      id: "pop",
      name: "Tactile pop",
      sub: "Checkboxes, badges and confirmed states spring slightly past rest",
      value: "180ms",
      playClass: "dsx-play-pop",
    },
    {
      id: "glide",
      name: "Glide",
      sub: "Segmented indicators and sliding tabs track smoothly across options",
      value: "280ms",
      playClass: "dsx-play-glide",
    },
    {
      id: "sheen",
      name: "Shimmer",
      sub: "Active agent thinking and loading placeholders",
      value: "1.4s loop",
      playClass: "dsx-play-sheen",
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col pt-4 pb-16">
      <div className="mb-7">
        <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
          {t("ds.navMotionInteraction")}
        </h2>
        <p className="mt-1 text-[14px] text-muted-foreground">
          {perceptual?.motionFeel || t("ds.motionPatternsHint")}
        </p>
      </div>

      <div className="flex flex-col gap-6">
        <SpecSection title={t("ds.motionEasings")} note={motionSpec?.reducedMotionRule}>
          {easings.map((e) => (
            <SpecRow
              key={e.name}
              preview={
                <svg viewBox="0 0 32 32" className="size-8 overflow-visible" aria-hidden="true">
                  <path
                    d="M3 29 H29 M3 29 V3"
                    stroke="var(--card-stroke)"
                    strokeWidth="1.5"
                    fill="none"
                  />
                  <path
                    d={
                      e.name.toLowerCase().includes("spring")
                        ? "M3 29 C 10 2, 16 0, 29 5"
                        : "M3 29 C 9 4, 14 3, 29 3"
                    }
                    stroke="var(--foreground)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
              }
              name={e.name}
              sub={e.usage}
              value={e.value}
            />
          ))}
        </SpecSection>

        <SpecSection title={t("ds.motionDurations")} note={t("ds.motionPatternsHint")}>
          {durations.map((d) => {
            const isHover = hoveredMotion === `dur:${d.name}`;
            return (
              <button
                key={d.name}
                type="button"
                onMouseEnter={() => setHoveredMotion(`dur:${d.name}`)}
                onMouseLeave={() => setHoveredMotion(null)}
                onFocus={() => setHoveredMotion(`dur:${d.name}`)}
                onBlur={() => setHoveredMotion(null)}
                className="studio-spec-row grid min-h-[56px] w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 py-2 pr-3 pl-2.5 text-left"
              >
                <div className="grid h-10 w-10 place-items-center">
                  <div className="relative h-1 w-8 overflow-hidden rounded-full bg-border">
                    <span
                      style={{
                        transitionDuration: `${d.ms}ms`,
                        transform: isHover ? "scaleX(1)" : "scaleX(0.18)",
                      }}
                      className="absolute inset-0 origin-left rounded-full bg-foreground transition-transform ease-out"
                    />
                  </div>
                </div>
                <div className="grid min-w-0 gap-0.5">
                  <div className="truncate text-[13.5px] font-medium text-foreground">{d.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{d.usage}</div>
                </div>
                <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                  {d.ms}ms
                </span>
              </button>
            );
          })}
        </SpecSection>

        <SpecSection title={t("ds.motionPatterns")} note={t("ds.motionPatternsHint")}>
          {behaviors.map((b) => {
            const isHover = hoveredMotion === `beh:${b.id}`;
            return (
              <button
                key={b.id}
                type="button"
                onMouseEnter={() => setHoveredMotion(`beh:${b.id}`)}
                onMouseLeave={() => setHoveredMotion(null)}
                onFocus={() => setHoveredMotion(`beh:${b.id}`)}
                onBlur={() => setHoveredMotion(null)}
                className="studio-spec-row grid min-h-[56px] w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 py-2 pr-3 pl-2.5 text-left"
              >
                <div className="grid h-10 w-10 place-items-center">
                  <div className="grid size-8 place-items-center overflow-hidden rounded-lg bg-foreground/[0.04]">
                    <i
                      className={cn(
                        "block",
                        b.id === "sheen"
                          ? "h-2 w-6 rounded-[3px] bg-border"
                          : "size-3.5 rounded-[4px] bg-foreground",
                        isHover && b.playClass,
                      )}
                    />
                  </div>
                </div>
                <div className="grid min-w-0 gap-0.5">
                  <div className="truncate text-[13.5px] font-medium text-foreground">{b.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{b.sub}</div>
                </div>
                <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                  {b.value}
                </span>
              </button>
            );
          })}
        </SpecSection>

        <SpecSection title={t("ds.focusSpec")} note={focusSpec?.textFieldRule}>
          <SpecRow
            preview={
              <span className="h-5 w-[30px] rounded-[6px] bg-card shadow-[0_0_0_1px_var(--card-stroke)] outline-2 outline-offset-2 outline-ring" />
            }
            name={t("ds.focusOutside")}
            sub={t("ds.focusTextField")}
            value={`${focusSpec?.ringWidth ?? "2px"} / offset ${focusSpec?.offset ?? "2px"}`}
          />
        </SpecSection>
      </div>

      {!hideNavigation && onNavigate && (
        <SectionPager current="motion" labels={sectionLabels} onNavigate={onNavigate} />
      )}
    </div>
  );
}
