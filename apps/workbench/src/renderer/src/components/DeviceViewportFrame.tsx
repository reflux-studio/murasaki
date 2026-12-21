import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { FrameShell, TargetPlatform } from "../../../shared/ipc-types";
import { getShellSafeAreaStyle, WATCHOS_DEFAULT_FRAME_SIZE } from "./device-shell-model";

export * from "./device-shell-model";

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
  frameShell?: FrameShell;
  platforms?: TargetPlatform[];
}

export const DEFAULT_DEVICE_PRESET: DevicePreset = {
  id: "responsive",
  labelKey: "canvas.presetResponsive",
  category: "desktop",
  width: null,
  height: null,
  rotatable: false,
  shell: "safari",
  frameShell: "web-safari",
  platforms: ["web-desktop", "macos-desktop", "win11-desktop", "ubuntu-desktop"],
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
    frameShell: "web-safari",
    platforms: ["web-desktop", "macos-desktop", "win11-desktop", "ubuntu-desktop"],
  },
  {
    id: "macbook-1280",
    labelKey: "canvas.presetMacbook1280",
    category: "desktop",
    width: 1280,
    height: 800,
    rotatable: false,
    shell: "safari",
    frameShell: "macos-inset",
    platforms: ["macos-desktop", "web-desktop"],
  },
  {
    id: "ipad-air",
    labelKey: "canvas.presetIpadAir",
    category: "tablet",
    width: 820,
    height: 1180,
    rotatable: true,
    shell: "tablet",
    frameShell: "ipados",
    platforms: ["ipados-tablet"],
  },
  {
    id: "iphone-16-pro",
    labelKey: "canvas.presetIphone16Pro",
    category: "mobile",
    width: 393,
    height: 852,
    rotatable: true,
    shell: "iphone",
    frameShell: "ios-iphone",
    platforms: ["ios-mobile"],
  },
  {
    id: "iphone-se",
    labelKey: "canvas.presetIphoneSe",
    category: "mobile",
    width: 375,
    height: 667,
    rotatable: true,
    shell: "iphone",
    frameShell: "ios-iphone",
    platforms: ["ios-mobile"],
  },
  {
    id: "android",
    labelKey: "canvas.presetAndroid",
    category: "mobile",
    width: 360,
    height: 800,
    rotatable: true,
    shell: "iphone",
    frameShell: "android",
    platforms: ["android-mobile", "harmony-mobile"],
  },
  {
    id: "slide-16-9",
    labelKey: "canvas.presetSlide169",
    category: "presentation",
    width: 1280,
    height: 720,
    rotatable: false,
    shell: "none",
    frameShell: "none",
  },
  {
    id: "poster-3-4",
    labelKey: "canvas.presetPoster34",
    category: "presentation",
    width: 900,
    height: 1200,
    rotatable: true,
    shell: "none",
    frameShell: "none",
  },
  {
    id: "custom",
    labelKey: "canvas.presetCustom",
    category: "custom",
    width: 393,
    height: 852,
    rotatable: true,
    shell: "none",
    frameShell: "none",
  },
];

export interface DeviceViewportFrameProps {
  preset: DevicePreset;
  shellOverride?: FrameShell;
  width: number | null;
  height: number | null;
  rotated: boolean;
  showFrame: boolean;
  urlLabel: string;
  children: ReactNode;
}

function resolveEffectiveShell(preset: DevicePreset, shellOverride?: FrameShell): FrameShell {
  if (shellOverride) return shellOverride;
  if (preset.frameShell) return preset.frameShell;
  if (preset.shell === "safari") return "web-safari";
  if (preset.shell === "tablet") return "ipados";
  if (preset.shell === "iphone") return "ios-iphone";
  return "none";
}

export function DeviceViewportFrame({
  preset,
  shellOverride,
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
  const shell = resolveEffectiveShell(preset, shellOverride);

  if (!showFrame || shell === "none") {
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

  // macOS hiddenInset native desktop app shell (D9):
  // Overlays traffic lights transparently & injects safe-area CSS variables without double titlebar.
  if (shell === "macos-inset") {
    const safeAreaStyle: CSSProperties = {
      ...(isResponsive ? {} : { width: effectiveW, height: effectiveH }),
      ...getShellSafeAreaStyle("macos-inset"),
    };
    return (
      <div
        data-frame-shell="macos-inset"
        className={cn(
          "relative overflow-hidden rounded-[12px] border border-black/12 bg-white shadow-2xl transition-all dark:border-white/15",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={safeAreaStyle}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-[14px] left-[14px] z-30 flex items-center gap-[8px]"
        >
          <span className="size-[12px] rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]" />
          <span className="size-[12px] rounded-full bg-[#febc2e] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]" />
          <span className="size-[12px] rounded-full bg-[#28c840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]" />
        </div>
        <div className="h-full w-full">{children}</div>
      </div>
    );
  }

  // Classic macOS Desktop Window (standard titlebar)
  if (shell === "macos-window") {
    return (
      <div
        data-frame-shell="macos-window"
        className={cn(
          "flex flex-col overflow-hidden rounded-[12px] border border-border/80 bg-card shadow-2xl transition-all",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={isResponsive ? undefined : { width: effectiveW, height: effectiveH + 34 }}
      >
        <div className="flex h-[34px] shrink-0 items-center justify-between border-b bg-muted/65 px-3.5">
          <div className="flex items-center gap-[7px]">
            <span className="size-[11px] rounded-full bg-[#ff5f57]" />
            <span className="size-[11px] rounded-full bg-[#febc2e]" />
            <span className="size-[11px] rounded-full bg-[#28c840]" />
          </div>
          <span className="truncate text-[11.5px] font-medium text-foreground/80">{urlLabel}</span>
          <div className="w-12" />
        </div>
        <div className="min-h-0 flex-1 bg-white">{children}</div>
      </div>
    );
  }

  // Windows 11 Desktop Window
  if (shell === "win11") {
    return (
      <div
        data-frame-shell="win11"
        className={cn(
          "flex flex-col overflow-hidden rounded-[8px] border border-border/80 bg-card shadow-2xl transition-all",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={isResponsive ? undefined : { width: effectiveW, height: effectiveH + 32 }}
      >
        <div className="flex h-[32px] shrink-0 items-center justify-between border-b bg-muted/55 pl-3">
          <span className="truncate text-[11.5px] text-foreground/85">{urlLabel}</span>
          <div className="flex h-full items-center text-[11px] text-muted-foreground">
            <span className="flex h-full w-10 items-center justify-center">─</span>
            <span className="flex h-full w-10 items-center justify-center">▢</span>
            <span className="flex h-full w-10 items-center justify-center">✕</span>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-white">{children}</div>
      </div>
    );
  }

  // Ubuntu GNOME Desktop Window
  if (shell === "ubuntu") {
    return (
      <div
        data-frame-shell="ubuntu"
        className={cn(
          "flex flex-col overflow-hidden rounded-[10px] border border-border/80 bg-card shadow-2xl transition-all",
          isResponsive ? "h-full w-full" : "shrink-0",
        )}
        style={isResponsive ? undefined : { width: effectiveW, height: effectiveH + 34 }}
      >
        <div className="flex h-[34px] shrink-0 items-center justify-between border-b bg-[#2c2c2c] px-3 text-white/90">
          <div className="w-14" />
          <span className="truncate text-[11.5px] font-medium">{urlLabel}</span>
          <div className="flex items-center gap-2 text-[10px]">
            <span className="flex size-4 items-center justify-center rounded-full bg-white/15">
              −
            </span>
            <span className="flex size-4 items-center justify-center rounded-full bg-white/15">
              □
            </span>
            <span className="flex size-4 items-center justify-center rounded-full bg-[#e95420]">
              ×
            </span>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-white">{children}</div>
      </div>
    );
  }

  // Web Safari Browser Window
  if (shell === "web-safari") {
    return (
      <div
        data-frame-shell="web-safari"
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

  // Apple Watch Shell (`watchos`)
  if (shell === "watchos") {
    return (
      <div
        data-frame-shell="watchos"
        className="relative flex shrink-0 flex-col items-center rounded-[44px] bg-[#18181b] p-3 shadow-2xl ring-2 ring-[#3f3f46]/80 transition-all"
      >
        {/* Digital Crown */}
        <div
          aria-hidden="true"
          data-watch-crown="true"
          className="pointer-events-none absolute top-[26%] -right-[7px] h-10 w-[7px] rounded-r-md bg-gradient-to-b from-[#52525b] via-[#27272a] to-[#3f3f46] ring-1 ring-black/40"
        />
        {/* Side Button */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-[54%] -right-[5px] h-12 w-[5px] rounded-r-sm bg-[#27272a] ring-1 ring-black/40"
        />
        <div
          className="relative flex flex-col overflow-hidden rounded-[32px] bg-black"
          style={{
            width: effectiveW ?? WATCHOS_DEFAULT_FRAME_SIZE.width,
            height: effectiveH ?? WATCHOS_DEFAULT_FRAME_SIZE.height,
          }}
        >
          <div className="min-h-0 w-full flex-1">{children}</div>
        </div>
      </div>
    );
  }

  // Mobile & Tablet Shells (`ios-iphone`, `ipados`, `android`, `harmony`)
  const isTablet = shell === "ipados";
  const isPortrait = (effectiveH ?? 0) >= (effectiveW ?? 0);

  return (
    <div
      data-frame-shell={shell}
      className={cn(
        "relative flex shrink-0 flex-col items-center bg-[#18181b] shadow-2xl ring-1 ring-white/15 transition-all",
        isTablet ? "rounded-[28px] p-3.5" : "rounded-[42px] p-3",
      )}
    >
      <div
        className={cn(
          "relative flex flex-col overflow-hidden bg-white",
          isTablet ? "rounded-[16px]" : "rounded-[30px]",
        )}
        style={{
          width: effectiveW ?? (isTablet ? 820 : 393),
          height: effectiveH ?? (isTablet ? 1180 : 852),
        }}
      >
        {!isTablet && isPortrait && (
          <div className="pointer-events-none flex h-7 shrink-0 items-center justify-center bg-transparent">
            {shell === "android" ? (
              <div className="size-[11px] rounded-full bg-[#09090b]" />
            ) : shell === "harmony" ? (
              <div className="h-[14px] w-[52px] rounded-full bg-[#09090b]" />
            ) : (
              <div className="h-[18px] w-[84px] rounded-full bg-[#09090b] shadow-xs" />
            )}
          </div>
        )}
        <div className="min-h-0 w-full flex-1">{children}</div>
        {isPortrait && (
          <div className="pointer-events-none flex h-4 shrink-0 items-center justify-center bg-transparent">
            <div className="h-1 w-28 rounded-full bg-black/20" />
          </div>
        )}
      </div>
    </div>
  );
}
