import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type DeviceCategory = "desktop" | "tablet" | "mobile" | "presentation" | "custom";
export type DeviceShellKind = "safari" | "iphone" | "tablet" | "none";

export type DevicePresetLabelKey =
  | "canvas.presetResponsive"
  | "canvas.presetDesktop1440"
  | "canvas.presetMacbook1280"
  | "canvas.presetIpadAir"
  | "canvas.presetIphone16Pro"
  | "canvas.presetIphoneSe"
  | "canvas.presetAndroid"
  | "canvas.presetSlide169"
  | "canvas.presetPoster34"
  | "canvas.presetCustom";

export interface DevicePreset {
  id: string;
  labelKey: DevicePresetLabelKey;
  category: DeviceCategory;
  width: number | null;
  height: number | null;
  rotatable: boolean;
  shell: DeviceShellKind;
}

export const DEFAULT_DEVICE_PRESET: DevicePreset = {
  id: "responsive",
  labelKey: "canvas.presetResponsive",
  category: "desktop",
  width: null,
  height: null,
  rotatable: false,
  shell: "safari",
};

export const DEVICE_PRESETS: DevicePreset[] = [
  DEFAULT_DEVICE_PRESET,
  {
    id: "desktop-1440",
    labelKey: "canvas.presetDesktop1440",
    category: "desktop",
    width: 1440,
    height: 900,
    rotatable: false,
    shell: "safari",
  },
  {
    id: "macbook-1280",
    labelKey: "canvas.presetMacbook1280",
    category: "desktop",
    width: 1280,
    height: 800,
    rotatable: false,
    shell: "safari",
  },
  {
    id: "ipad-air",
    labelKey: "canvas.presetIpadAir",
    category: "tablet",
    width: 820,
    height: 1180,
    rotatable: true,
    shell: "tablet",
  },
  {
    id: "iphone-16-pro",
    labelKey: "canvas.presetIphone16Pro",
    category: "mobile",
    width: 393,
    height: 852,
    rotatable: true,
    shell: "iphone",
  },
  {
    id: "iphone-se",
    labelKey: "canvas.presetIphoneSe",
    category: "mobile",
    width: 375,
    height: 667,
    rotatable: true,
    shell: "iphone",
  },
  {
    id: "android",
    labelKey: "canvas.presetAndroid",
    category: "mobile",
    width: 360,
    height: 800,
    rotatable: true,
    shell: "iphone",
  },
  {
    id: "slide-16-9",
    labelKey: "canvas.presetSlide169",
    category: "presentation",
    width: 1280,
    height: 720,
    rotatable: false,
    shell: "none",
  },
  {
    id: "poster-3-4",
    labelKey: "canvas.presetPoster34",
    category: "presentation",
    width: 900,
    height: 1200,
    rotatable: true,
    shell: "none",
  },
  {
    id: "custom",
    labelKey: "canvas.presetCustom",
    category: "custom",
    width: 393,
    height: 852,
    rotatable: true,
    shell: "none",
  },
];

export interface DeviceViewportFrameProps {
  preset: DevicePreset;
  width: number | null;
  height: number | null;
  rotated: boolean;
  showFrame: boolean;
  urlLabel: string;
  children: ReactNode;
}

export function DeviceViewportFrame({
  preset,
  width,
  height,
  rotated,
  showFrame,
  urlLabel,
  children,
}: DeviceViewportFrameProps) {
  const effectiveW = width !== null && height !== null ? (rotated ? height : width) : null;
  const effectiveH = width !== null && height !== null ? (rotated ? width : height) : null;
  const isResponsive = effectiveW === null || effectiveH === null;

  if (!showFrame || preset.shell === "none") {
    return (
      <div
        className={cn(
          "overflow-hidden rounded-lg border bg-white shadow-xl transition-all",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={isResponsive ? undefined : { width: effectiveW, height: effectiveH }}
      >
        {children}
      </div>
    );
  }

  if (preset.shell === "safari") {
    return (
      <div
        className={cn(
          "flex flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xl transition-all",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={isResponsive ? undefined : { width: effectiveW, height: effectiveH + 38 }}
      >
        <div className="flex h-[38px] shrink-0 items-center justify-between border-b bg-muted/60 px-3.5">
          <div className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </div>
          <div className="mx-4 flex h-6 max-w-sm flex-1 items-center justify-center rounded-md border bg-background/80 px-3 font-mono text-[11px] text-muted-foreground">
            <span className="truncate">{urlLabel}</span>
          </div>
          <div className="w-10" />
        </div>
        <div className="min-h-0 flex-1 bg-white">{children}</div>
      </div>
    );
  }

  const isTablet = preset.shell === "tablet";
  const isPortrait = (effectiveH ?? 0) >= (effectiveW ?? 0);

  return (
    <div
      className={cn(
        "relative flex shrink-0 flex-col items-center bg-[#18181b] shadow-2xl ring-1 ring-white/15 transition-all",
        isTablet ? "rounded-[28px] p-3.5" : "rounded-[42px] p-3",
      )}
    >
      {/* Hardware Screen Viewport Cutout */}
      <div
        className={cn(
          "relative flex flex-col overflow-hidden bg-white",
          isTablet ? "rounded-[16px]" : "rounded-[30px]",
        )}
        style={{
          width: effectiveW ?? 393,
          height: effectiveH ?? 852,
        }}
      >
        {/* Dynamic Island / Hardware Status Pill on Portrait Mobile */}
        {!isTablet && isPortrait && (
          <div className="pointer-events-none flex h-7 shrink-0 items-center justify-center bg-transparent">
            <div className="h-[18px] w-[84px] rounded-full bg-[#09090b] shadow-xs" />
          </div>
        )}
        <div className="min-h-0 w-full flex-1">{children}</div>
        {/* Home Indicator */}
        {isPortrait && (
          <div className="pointer-events-none flex h-4 shrink-0 items-center justify-center bg-transparent">
            <div className="h-1 w-28 rounded-full bg-black/20" />
          </div>
        )}
      </div>
    </div>
  );
}
