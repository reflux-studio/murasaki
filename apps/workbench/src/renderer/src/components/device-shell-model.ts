import type { CSSProperties } from "react";
import type { FrameShell, TargetPlatform } from "../../../shared/ipc-types";

export const ALL_FRAME_SHELLS: FrameShell[] = [
  "macos-window",
  "macos-inset",
  "win11",
  "ubuntu",
  "ios-iphone",
  "ipados",
  "android",
  "harmony",
  "watchos",
  "web-safari",
  "none",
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

export const WATCHOS_DEFAULT_FRAME_SIZE = { width: 198, height: 242 } as const;

export function getShellSafeAreaStyle(shell: FrameShell): CSSProperties | undefined {
  if (shell === "macos-inset") {
    return {
      ["--murasaki-safe-top" as string]: "38px",
      ["--murasaki-traffic-light-width" as string]: "78px",
    };
  }
  return undefined;
}

/**
 * Return strictly compatible OS/device shells for a frame's declared dimensions and app targets.
 * Frame width/height are fixed by the frame itself; users only switch between compatible shells.
 * Design System language boards lock strictly to the frameless `none` shell.
 */
export function getCompatibleShellsForFrame(
  frame?: { w: number; h: number; shell?: FrameShell } | null,
  targets?: TargetPlatform[],
  options?: { isDesignSystemBoard?: boolean },
): FrameShell[] {
  if (options?.isDesignSystemBoard) {
    return ["none"];
  }
  const w = frame?.w ?? 1440;
  const h = frame?.h ?? 900;
  const declared = frame?.shell;

  // Strict target-driven filtering: when app targets are declared, only shells belonging
  // to those targets are offered (`responsive` maps exclusively to the frameless shell).
  if (targets && targets.length > 0) {
    if (targets.every((t) => t === "responsive")) {
      return ["none"];
    }
    const targetShells: Record<TargetPlatform, FrameShell[]> = {
      "macos-desktop": ["macos-inset", "macos-window"],
      "win11-desktop": ["win11"],
      "ubuntu-desktop": ["ubuntu"],
      "web-desktop": ["web-safari"],
      "ios-mobile": ["ios-iphone"],
      "ipados-tablet": ["ipados"],
      "android-mobile": ["android"],
      "harmony-mobile": ["harmony"],
      watchos: ["watchos"],
      responsive: [],
    };
    const matched: FrameShell[] = ["none"];
    for (const target of targets) {
      for (const shell of targetShells[target]) {
        if (!matched.includes(shell)) matched.push(shell);
      }
    }
    return matched;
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
    shells = ["none", "ios-iphone", "android", "harmony"];
  } else if ((w <= 1024 && h > w) || declared === "ipados") {
    shells = ["none", "ipados"];
  } else {
    shells = ["none", "macos-inset", "macos-window", "web-safari", "win11", "ubuntu"];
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
