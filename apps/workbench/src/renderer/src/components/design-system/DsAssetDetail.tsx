import {
  CheckIcon,
  ChevronRightIcon,
  Code2Icon,
  CopyIcon,
  EyeIcon,
  Maximize2Icon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SandboxRenderer, type SandboxRendererHandle } from "@/components/SandboxRenderer";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import type {
  AssetProp,
  AssetUsage,
  RenderTarget,
  ResolvedComponentItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
} from "../../../../shared/ipc-types";
import { DsAssetThumb } from "./DsAssetThumb";
import type { AnyDsAsset, DsModuleKind, DsNavTarget } from "./ds-types";

interface DsAssetDetailProps {
  asset: AnyDsAsset;
  activeServerUrl: string | null;
  isProjectMode: boolean;
  projectId: string | null;
  dsId: string | null;
  dsVersion?: string;
  showSourceBadges: boolean;
  allComponents: ResolvedComponentItem[];
  allPatterns: ResolvedPatternItem[];
  allExemplars: ResolvedExemplarItem[];
  allMotions: ResolvedMotionItem[];
  registerSandboxRef: (key: string) => (handle: SandboxRendererHandle | null) => void;
  onNavigate: (target: DsNavTarget) => void;
  onOpenFullscreen: (payload: {
    title: string;
    subtitle?: string;
    mode: "component" | "present";
    source?: string;
    target: RenderTarget;
    isComponentKind: boolean;
  }) => void;
}

export function DsAssetDetail({
  asset,
  activeServerUrl,
  isProjectMode,
  projectId,
  dsId,
  dsVersion,
  showSourceBadges,
  allComponents,
  allPatterns,
  allExemplars,
  allMotions,
  registerSandboxRef,
  onNavigate,
  onOpenFullscreen,
}: DsAssetDetailProps) {
  const { t } = useI18n();
  const [stageTab, setStageTab] = useState<"preview" | "code">("preview");
  const [sourceCode, setSourceCode] = useState<string | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const item = asset.item;
  const specimen: RenderTarget | undefined = item.specimen;
  const codeFileToRead: string | undefined =
    (asset.module === "components" ? asset.item.sourceFile : undefined) ?? specimen?.file;

  const assetIdentity = `${asset.module}:${item.sourceId}:${item.id}`;
  useEffect(() => {
    void assetIdentity;
    setStageTab("preview");
    setSourceCode(null);
  }, [assetIdentity]);

  useEffect(() => {
    if (stageTab !== "code" || !codeFileToRead || sourceCode !== null) return;
    let cancelled = false;
    setSourceLoading(true);
    const loadPromise =
      isProjectMode && projectId
        ? window.murasaki.project.readResolvedDsSourceFile(projectId, item.sourceId, codeFileToRead)
        : dsId
          ? window.murasaki.ds.readSourceFile(
              dsId,
              codeFileToRead,
              dsVersion ? { version: dsVersion } : undefined,
            )
          : Promise.resolve("");

    void loadPromise
      .then((code) => {
        if (!cancelled) setSourceCode(code);
      })
      .catch(() => {
        if (!cancelled) setSourceCode("");
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    stageTab,
    codeFileToRead,
    sourceCode,
    isProjectMode,
    projectId,
    dsId,
    dsVersion,
    item.sourceId,
  ]);

  const moduleLabel =
    asset.module === "components"
      ? t("ds.navComponents")
      : asset.module === "patterns"
        ? t("ds.navPatterns")
        : asset.module === "exemplars"
          ? t("ds.navExemplars")
          : t("ds.navMotions");

  type RefAssetCard = {
    module: DsModuleKind;
    sourceId: string;
    id: string;
    name: string;
    description: string;
    specimen?: RenderTarget;
  };

  const resolveAssetById = useMemo(() => {
    const map = new Map<string, RefAssetCard>();
    for (const c of allComponents) {
      map.set(c.id, {
        module: "components",
        sourceId: c.sourceId,
        id: c.id,
        name: c.name,
        description: c.description,
        specimen: c.specimen,
      });
    }
    for (const p of allPatterns) {
      map.set(p.id, {
        module: "patterns",
        sourceId: p.sourceId,
        id: p.id,
        name: p.name,
        description: p.description,
        specimen: p.specimen,
      });
    }
    for (const e of allExemplars) {
      map.set(e.id, {
        module: "exemplars",
        sourceId: e.sourceId,
        id: e.id,
        name: e.name,
        description: e.description,
        specimen: e.specimen,
      });
    }
    for (const m of allMotions) {
      map.set(m.id, {
        module: "motions",
        sourceId: m.sourceId,
        id: m.id,
        name: m.name,
        description: m.description,
        specimen: m.specimen,
      });
    }
    return (idOrName: string) => {
      const direct = map.get(idOrName);
      if (direct) return direct;
      const lower = idOrName.toLowerCase();
      for (const v of map.values()) {
        if (v.id.toLowerCase() === lower || v.name.toLowerCase() === lower) return v;
      }
      return null;
    };
  }, [allComponents, allPatterns, allExemplars, allMotions]);

  const { usesRefs, usedInRefs } = useMemo(() => {
    const uses: RefAssetCard[] = [];
    const usedIn: RefAssetCard[] = [];

    if (asset.module === "patterns") {
      for (const compId of asset.item.components) {
        const match = resolveAssetById(compId);
        if (match) uses.push(match);
      }
      for (const ex of allExemplars) {
        if (ex.patterns.includes(item.id)) {
          usedIn.push({
            module: "exemplars",
            sourceId: ex.sourceId,
            id: ex.id,
            name: ex.name,
            description: ex.description,
            specimen: ex.specimen,
          });
        }
      }
    } else if (asset.module === "exemplars") {
      for (const patId of asset.item.patterns) {
        const match = resolveAssetById(patId);
        if (match) uses.push(match);
      }
      for (const compId of asset.item.components) {
        const match = resolveAssetById(compId);
        if (match && !uses.some((u) => u.id === match.id)) uses.push(match);
      }
    } else if (asset.module === "components") {
      for (const pat of allPatterns) {
        if (pat.components.includes(item.id)) {
          usedIn.push({
            module: "patterns",
            sourceId: pat.sourceId,
            id: pat.id,
            name: pat.name,
            description: pat.description,
            specimen: pat.specimen,
          });
        }
      }
      for (const ex of allExemplars) {
        if (ex.components.includes(item.id)) {
          usedIn.push({
            module: "exemplars",
            sourceId: ex.sourceId,
            id: ex.id,
            name: ex.name,
            description: ex.description,
            specimen: ex.specimen,
          });
        }
      }
    }

    for (const relId of item.related ?? []) {
      const match = resolveAssetById(relId);
      if (match && !uses.some((u) => u.id === match.id) && !usedIn.some((u) => u.id === match.id)) {
        uses.push(match);
      }
    }

    return { usesRefs: uses, usedInRefs: usedIn };
  }, [asset, item, allPatterns, allExemplars, resolveAssetById]);

  const usage: AssetUsage | undefined = item.usage;
  const propsList: AssetProp[] =
    asset.module === "components" || asset.module === "motions" ? (asset.item.props ?? []) : [];
  const motionNotes = asset.module !== "motions" ? (asset.item.motion ?? []) : [];
  const responsiveNotes = asset.module !== "motions" ? (asset.item.responsive ?? []) : [];
  const keyboardNotes = asset.module !== "motions" ? (asset.item.keyboard ?? []) : [];
  const a11yNotes = asset.module !== "motions" ? (asset.item.a11y ?? []) : [];

  const isComponentKind = asset.module === "components" || asset.module === "motions";
  const stageHeightClass = isComponentKind ? "h-[400px]" : "h-[520px]";

  return (
    <div className="mx-auto flex w-full max-w-[894px] flex-col pt-2 pb-20">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col">
        <nav className="flex h-6 items-center gap-1.5 text-[12.5px] text-muted-foreground">
          <button
            type="button"
            onClick={() => onNavigate({ kind: "module-index", module: asset.module })}
            className="transition-colors hover:text-foreground"
          >
            {moduleLabel}
          </button>
          {item.category && (
            <>
              <ChevronRightIcon className="size-3 text-muted-foreground/60" />
              <span>{item.category}</span>
            </>
          )}
          <ChevronRightIcon className="size-3 text-muted-foreground/60" />
          <span className="text-foreground">{item.name}</span>
        </nav>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h2 className="text-[30px] leading-[38px] font-semibold tracking-[-0.025em] text-foreground">
            {item.name}
          </h2>
          <code className="rounded-md bg-muted px-2 py-0.5 font-mono text-[12px] text-muted-foreground">
            {item.id}
          </code>
          {showSourceBadges && (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11.5px] font-medium text-muted-foreground">
              {item.sourceKind === "local" ? t("ds.sourceLocal") : item.sourceId}
            </span>
          )}
        </div>
        <p className="mt-2 max-w-2xl text-[15px] leading-[24px] text-muted-foreground">
          {item.description}
        </p>
      </div>

      {/* Preview Bar & Stage */}
      <div className="mt-7 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="studio-segmented">
            <button
              type="button"
              data-active={stageTab === "preview"}
              onClick={() => setStageTab("preview")}
              className="studio-segmented-item inline-flex h-[28px] items-center gap-1.5 px-3 text-[12.5px]"
            >
              <EyeIcon className="size-3.5" />
              <span>{t("ds.tabPreview")}</span>
            </button>
            <button
              type="button"
              disabled={!codeFileToRead}
              data-active={stageTab === "code"}
              onClick={() => setStageTab("code")}
              className="studio-segmented-item inline-flex h-[28px] items-center gap-1.5 px-3 text-[12.5px] disabled:opacity-45"
            >
              <Code2Icon className="size-3.5" />
              <span>{t("ds.tabCode")}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {stageTab === "preview" && specimen && activeServerUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  title={t("ds.reloadSpecimen")}
                  aria-label={t("ds.reloadSpecimen")}
                  className="studio-card-elevated inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-all hover:text-foreground hover:shadow-(--shadow-lift) active:scale-95"
                >
                  <RefreshCwIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenFullscreen({
                      title: item.name,
                      subtitle: item.id,
                      mode: isComponentKind ? "component" : "present",
                      source: isProjectMode ? item.sourceId : undefined,
                      target: specimen,
                      isComponentKind,
                    })
                  }
                  title={t("ds.fullscreenPreview")}
                  aria-label={t("ds.fullscreenPreview")}
                  className="studio-card-elevated inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-all hover:text-foreground hover:shadow-(--shadow-lift) active:scale-95"
                >
                  <Maximize2Icon className="size-3.5" />
                </button>
              </>
            )}
            {stageTab === "code" && sourceCode && (
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={() => {
                  void navigator.clipboard.writeText(sourceCode).catch(() => undefined);
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1400);
                }}
              >
                {copiedCode ? (
                  <CheckIcon data-icon="inline-start" className="text-live" />
                ) : (
                  <CopyIcon data-icon="inline-start" />
                )}
                {t("common.copy")}
              </Button>
            )}
          </div>
        </div>

        {/* Crisp Framed Preview / Code Stage */}
        <div className="overflow-hidden rounded-[18px] border border-border bg-preview shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {stageTab === "preview" ? (
            specimen && activeServerUrl ? (
              <div className={`${stageHeightClass} w-full`}>
                <SandboxRenderer
                  ref={registerSandboxRef(`asset:${asset.module}:${item.sourceId}:${item.id}`)}
                  key={`${asset.module}:${item.sourceId}:${item.id}:${specimen.file}:${specimen.export ?? ""}:${reloadNonce}`}
                  serverUrl={activeServerUrl}
                  source={isProjectMode ? item.sourceId : undefined}
                  target={specimen}
                  mode={isComponentKind ? "component" : "present"}
                  label={item.name}
                  title={`${item.name} specimen`}
                  interactive
                  className="h-full w-full border-0"
                />
              </div>
            ) : (
              <div className="flex h-[240px] flex-col items-center justify-center gap-1.5 px-6 text-center">
                <div className="text-[13.5px] font-medium text-foreground">
                  {t("ds.noEntryConfigured", { id: item.id })}
                </div>
                <p className="max-w-md text-[13px] leading-relaxed text-muted-foreground">
                  {t("ds.noEntryConfiguredDesc")}
                </p>
              </div>
            )
          ) : (
            <div className="max-h-[520px] overflow-auto p-5">
              {sourceLoading ? (
                <div className="text-[13px] text-muted-foreground">{t("common.loading")}</div>
              ) : (
                <pre
                  data-selectable="true"
                  className="font-mono text-[12.5px] leading-relaxed text-foreground select-text"
                >
                  {sourceCode || t("ds.noSourceAvailable")}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Single-Column Vertical Documentation Flow */}
      <div className="mt-12 flex flex-col gap-10">
        {usage && usage.whenToUse.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.whenToUse")}
            </h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {usage.whenToUse.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {usage && (usage.whenNotToUse.length > 0 || usage.instead.length > 0) && (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.avoidInstead")}
            </h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {usage.whenNotToUse.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {usage.instead.map((rule) => {
                const targetMatch = resolveAssetById(rule.targetId ?? rule.use);
                return (
                  <li key={rule.scenario}>
                    {t("ds.insteadLinePre")}{" "}
                    <strong className="font-medium text-foreground">{rule.scenario}</strong>
                    {t("ds.insteadLineMid")}{" "}
                    {targetMatch ? (
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate({
                            kind: "asset",
                            module: targetMatch.module,
                            sourceId: targetMatch.sourceId,
                            id: targetMatch.id,
                          })
                        }
                        className="font-medium text-foreground underline decoration-border underline-offset-3 transition-colors hover:decoration-foreground"
                      >
                        {rule.use}
                      </button>
                    ) : (
                      <strong className="font-medium text-foreground">{rule.use}</strong>
                    )}
                    .
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Props / API Zebra Table */}
        {propsList.length > 0 && (
          <section className="flex flex-col gap-3">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.propsHeading")}
            </h3>
            <div className="studio-table-wrap">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>{t("ds.propName")}</th>
                    <th>{t("ds.propType")}</th>
                    <th>{t("ds.propDefault")}</th>
                    <th>{t("ds.propDescription")}</th>
                  </tr>
                </thead>
                <tbody>
                  {propsList.map((prop) => (
                    <tr key={prop.name}>
                      <td className="whitespace-nowrap">
                        <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[12px] font-medium text-foreground">
                          {prop.name}
                        </code>
                        {prop.required ? <span className="ml-1 text-destructive">*</span> : null}
                      </td>
                      <td className="font-mono text-[12px] text-muted-foreground">{prop.type}</td>
                      <td className="font-mono text-[12px] text-muted-foreground">
                        {prop.default ?? "—"}
                      </td>
                      <td className="text-[13px] text-muted-foreground">{prop.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Pattern Slots */}
        {asset.module === "patterns" && asset.item.slots.length > 0 && (
          <section className="flex flex-col gap-3">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.slotsHeading")}
            </h3>
            <div className="studio-spec-list">
              {asset.item.slots.map((slot) => (
                <div
                  key={slot.name}
                  className="studio-spec-row flex items-center justify-between gap-4 px-3.5 py-3 text-[13px]"
                >
                  <div className="flex items-center gap-2">
                    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[12px] font-medium text-foreground">
                      {slot.name}
                    </code>
                    {slot.required && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                        required
                      </span>
                    )}
                  </div>
                  <span className="text-right text-muted-foreground">{slot.description}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Motion / Responsive / Keyboard / Accessibility */}
        {motionNotes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.motionHeading")}
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {motionNotes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {responsiveNotes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              Responsive behavior
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {responsiveNotes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {keyboardNotes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.keyboardHeading")}
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {keyboardNotes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {a11yNotes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {t("ds.a11yHeading")}
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[14px] leading-[22px] text-muted-foreground marker:text-muted-foreground/50">
              {a11yNotes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {/* Bidirectional Visual Cross-References */}
        {(usesRefs.length > 0 || usedInRefs.length > 0) && (
          <section className="flex flex-col gap-6 border-t border-border/60 pt-8">
            {usesRefs.length > 0 && (
              <div className="flex flex-col gap-3">
                <h4 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
                  {t("ds.usesRelated")}
                </h4>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {usesRefs.map((ref) => (
                    <button
                      key={`${ref.module}:${ref.sourceId}:${ref.id}`}
                      type="button"
                      onClick={() =>
                        onNavigate({
                          kind: "asset",
                          module: ref.module,
                          sourceId: ref.sourceId,
                          id: ref.id,
                        })
                      }
                      className="studio-stage-card group flex flex-col text-left active:scale-[0.99]"
                    >
                      <DsAssetThumb
                        module={ref.module}
                        name={ref.name}
                        sourceId={ref.sourceId}
                        specimen={ref.specimen}
                        activeServerUrl={activeServerUrl}
                        isProjectMode={isProjectMode}
                      />
                      <div className="flex flex-col gap-0.5 px-2.5 py-2.5">
                        <span className="truncate text-[13px] font-medium text-foreground group-hover:underline group-hover:underline-offset-3">
                          {ref.name}
                        </span>
                        <span className="truncate text-[12px] text-muted-foreground">
                          {ref.description}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {usedInRefs.length > 0 && (
              <div className="flex flex-col gap-3">
                <h4 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
                  {t("ds.usedIn")}
                </h4>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {usedInRefs.map((ref) => (
                    <button
                      key={`${ref.module}:${ref.sourceId}:${ref.id}`}
                      type="button"
                      onClick={() =>
                        onNavigate({
                          kind: "asset",
                          module: ref.module,
                          sourceId: ref.sourceId,
                          id: ref.id,
                        })
                      }
                      className="studio-stage-card group flex flex-col text-left active:scale-[0.99]"
                    >
                      <DsAssetThumb
                        module={ref.module}
                        name={ref.name}
                        sourceId={ref.sourceId}
                        specimen={ref.specimen}
                        activeServerUrl={activeServerUrl}
                        isProjectMode={isProjectMode}
                      />
                      <div className="flex flex-col gap-0.5 px-2.5 py-2.5">
                        <span className="truncate text-[13px] font-medium text-foreground group-hover:underline group-hover:underline-offset-3">
                          {ref.name}
                        </span>
                        <span className="truncate text-[12px] text-muted-foreground">
                          {ref.description}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
