import { ComponentIcon, LayoutTemplateIcon, SparklesIcon, SquareStackIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SandboxRenderer } from "@/components/SandboxRenderer";
import type { RenderTarget } from "../../../../shared/ipc-types";
import type { DsModuleKind } from "./ds-types";

interface DsAssetThumbProps {
  module: DsModuleKind;
  name: string;
  sourceId: string;
  specimen?: RenderTarget;
  activeServerUrl: string | null;
  isProjectMode: boolean;
  meta?: string;
}

/**
 * Lazy-mounted live miniature preview for components, patterns, exemplars and motions.
 * Uses IntersectionObserver so large libraries only mount iframes when scrolled into view.
 */
export function DsAssetThumb({
  module,
  name,
  sourceId,
  specimen,
  activeServerUrl,
  isProjectMode,
  meta,
}: DsAssetThumbProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const isComponentKind = module === "components" || module === "motions";
  const StageIcon =
    module === "components"
      ? ComponentIcon
      : module === "patterns"
        ? SquareStackIcon
        : module === "exemplars"
          ? LayoutTemplateIcon
          : SparklesIcon;

  const canRenderLive = Boolean(specimen && activeServerUrl);

  return (
    <div ref={hostRef} className="studio-stage-well relative aspect-[16/10] w-full overflow-hidden">
      {canRenderLive && visible && specimen && activeServerUrl ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden select-none"
        >
          {isComponentKind ? (
            <div className="h-[166.67%] w-[166.67%] origin-top-left scale-[0.6]">
              <SandboxRenderer
                serverUrl={activeServerUrl}
                source={isProjectMode ? sourceId : undefined}
                target={specimen}
                mode="component"
                label={name}
                title={`${name} thumbnail`}
                interactive={false}
                className="h-full w-full border-0"
              />
            </div>
          ) : (
            <div className="h-[312.5%] w-[312.5%] origin-top-left scale-[0.32]">
              <SandboxRenderer
                serverUrl={activeServerUrl}
                source={isProjectMode ? sourceId : undefined}
                target={specimen}
                mode="present"
                label={name}
                title={`${name} thumbnail`}
                interactive={false}
                className="h-full w-full border-0"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground/45">
          <StageIcon className="size-7 stroke-[1.5]" />
          {meta && <span className="font-mono text-[11px] text-muted-foreground/70">{meta}</span>}
        </div>
      )}
    </div>
  );
}
