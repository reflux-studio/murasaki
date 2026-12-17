import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { FrameShell, TargetPlatform } from "../../../shared/ipc-types";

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

export const SHELL_LABELS: Record<FrameShell, string> = {
  none: "无边框",
  "macos-inset": "macOS 沉浸式",
  "macos-window": "macOS 窗口",
  "web-safari": "Safari 浏览器",
  win11: "Windows 11",
  ubuntu: "Ubuntu",
  "ios-iphone": "iPhone",
  ipados: "iPad",
  android: "Android",
  harmony: "HarmonyOS",
  watchos: "Apple Watch",
};

/**
 * Return strictly compatible OS/device shells for a frame's declared dimensions and app targets.
 * Frame width/height are fixed by the frame itself; users only switch between compatible shells.
 */
export function getCompatibleShellsForFrame(
  frame?: { w: number; h: number; shell?: FrameShell } | null,
  targets?: TargetPlatform[],
): FrameShell[] {
  const w = frame?.w ?? 1440;
  const h = frame?.h ?? 900;
  const declared = frame?.shell;

  // Pure responsive / frameless apps (e.g. PPT decks, posters) only use frameless shell unless declared
  if (targets && targets.length > 0 && targets.every((t) => t === "responsive")) {
    return declared && declared !== "none" ? ["none", declared] : ["none"];
  }

  let shells: FrameShell[];

  if (w <= 260 || declared === "watchos") {
    shells = ["none", "watchos"];
  } else if (
    w <= 480 ||
    declared === "ios-iphone" ||
    declared === "android" ||
    declared === "harmony"
  ) {
    const mobileMap: Array<{ target: TargetPlatform; shell: FrameShell }> = [
      { target: "ios-mobile", shell: "ios-iphone" },
      { target: "android-mobile", shell: "android" },
      { target: "harmony-mobile", shell: "harmony" },
    ];
    if (targets && targets.length > 0) {
      const targetSet = new Set(targets);
      const matched = mobileMap.filter((e) => targetSet.has(e.target)).map((e) => e.shell);
      shells =
        matched.length > 0 ? ["none", ...matched] : ["none", "ios-iphone", "android", "harmony"];
    } else {
      shells = ["none", "ios-iphone", "android", "harmony"];
    }
  } else if ((w <= 1024 && h > w) || declared === "ipados") {
    shells = ["none", "ipados"];
  } else {
    const desktopMap: Array<{ target: TargetPlatform; shells: FrameShell[] }> = [
      { target: "macos-desktop", shells: ["macos-inset", "macos-window"] },
      { target: "web-desktop", shells: ["web-safari"] },
      { target: "win11-desktop", shells: ["win11"] },
      { target: "ubuntu-desktop", shells: ["ubuntu"] },
    ];
    if (targets && targets.length > 0) {
      const targetSet = new Set(targets);
      const matched = desktopMap.filter((e) => targetSet.has(e.target)).flatMap((e) => e.shells);
      shells =
        matched.length > 0
          ? ["none", ...matched]
          : ["none", "macos-inset", "macos-window", "web-safari", "win11", "ubuntu"];
    } else {
      shells = ["none", "macos-inset", "macos-window", "web-safari", "win11", "ubuntu"];
    }
  }

  if (declared && !shells.includes(declared)) {
    return [...shells, declared];
  }
  return shells;
}

export function resolveDefaultShellForTarget(target?: TargetPlatform): FrameShell {
  switch (target) {
    case "macos-desktop":
      return "macos-inset";
    case "win11-desktop":
      return "win11";
    case "ubuntu-desktop":
      return "ubuntu";
    case "ios-mobile":
      return "ios-iphone";
    case "ipados-tablet":
      return "ipados";
    case "android-mobile":
      return "android";
    case "harmony-mobile":
      return "harmony";
    case "watchos":
      return "watchos";
    case "web-desktop":
      return "web-safari";
    case "responsive":
      return "none";
    default:
      return "none";
  }
}

/**
 * Total outer dimensions (in logical CSS px) rendered by DeviceViewportFrame for a given
 * content width/height and shell chrome, used for exact aspect-preserving fit scaling.
 */
export function getShellOuterDimensions(
  width: number,
  height: number,
  shell: FrameShell,
): { width: number; height: number } {
  switch (shell) {
    case "macos-window":
    case "ubuntu":
      return { width, height: height + 34 };
    case "win11":
      return { width, height: height + 32 };
    case "web-safari":
      return { width, height: height + 38 };
    case "ipados":
      return { width: width + 28, height: height + 28 };
    case "ios-iphone":
    case "android":
    case "harmony":
    case "watchos":
      return { width: width + 24, height: height + 24 };
    default:
      return { width, height };
  }
}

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
      ["--murasaki-safe-top" as string]: "38px",
      ["--murasaki-traffic-light-width" as string]: "78px",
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
            width: effectiveW ?? 198,
            height: effectiveH ?? 242,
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
