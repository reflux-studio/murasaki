import { describe, expect, it } from "vitest";
import {
  ALL_FRAME_SHELLS,
  getCompatibleShellsForFrame,
  getShellOuterDimensions,
  getShellSafeAreaStyle,
  resolveDefaultShellForTarget,
  SHELL_LABELS,
  WATCHOS_DEFAULT_FRAME_SIZE,
} from "../src/renderer/src/components/device-shell-model.js";

describe("DeviceViewportFrame shell model (TC-22)", () => {
  it("covers all 11 FrameShell values with labels and default target mapping", () => {
    expect(ALL_FRAME_SHELLS).toHaveLength(11);
    expect(new Set(ALL_FRAME_SHELLS).size).toBe(11);
    for (const shell of ALL_FRAME_SHELLS) {
      expect(SHELL_LABELS[shell]?.trim().length).toBeGreaterThan(0);
    }
    expect(resolveDefaultShellForTarget("watchos")).toBe("watchos");
    expect(resolveDefaultShellForTarget("macos-desktop")).toBe("macos-inset");
    expect(resolveDefaultShellForTarget("responsive")).toBe("none");
  });

  it("filters compatible shells strictly by app targets", () => {
    expect(getCompatibleShellsForFrame({ w: 198, h: 242 }, ["watchos"])).toEqual([
      "none",
      "watchos",
    ]);
    expect(getCompatibleShellsForFrame({ w: 1440, h: 900 }, ["web-desktop"])).toEqual([
      "none",
      "web-safari",
    ]);
    expect(getCompatibleShellsForFrame({ w: 1440, h: 900 }, ["macos-desktop"])).toEqual([
      "none",
      "macos-inset",
      "macos-window",
    ]);
    expect(
      getCompatibleShellsForFrame({ w: 1440, h: 900 }, [
        "web-desktop",
        "win11-desktop",
        "ubuntu-desktop",
      ]),
    ).toEqual(["none", "web-safari", "win11", "ubuntu"]);
    expect(getCompatibleShellsForFrame({ w: 393, h: 852 }, ["ios-mobile"])).toEqual([
      "none",
      "ios-iphone",
    ]);
    expect(getCompatibleShellsForFrame({ w: 393, h: 852 }, ["android-mobile"])).toEqual([
      "none",
      "android",
    ]);
    expect(getCompatibleShellsForFrame({ w: 820, h: 1180 }, ["ipados-tablet"])).toEqual([
      "none",
      "ipados",
    ]);
  });

  it("locks responsive decks and Design System boards to the frameless shell", () => {
    expect(getCompatibleShellsForFrame({ w: 1280, h: 720 }, ["responsive"])).toEqual(["none"]);
    expect(
      getCompatibleShellsForFrame({ w: 1280, h: 720, shell: "win11" }, ["responsive"]),
    ).toEqual(["none"]);
    expect(
      getCompatibleShellsForFrame({ w: 980, h: 900, shell: "win11" }, ["web-desktop"], {
        isDesignSystemBoard: true,
      }),
    ).toEqual(["none"]);
  });

  it("falls back to dimension-based shells when targets are omitted", () => {
    expect(getCompatibleShellsForFrame({ w: 198, h: 242 })).toEqual(["none", "watchos"]);
    expect(getCompatibleShellsForFrame({ w: 393, h: 852 })).toEqual([
      "none",
      "ios-iphone",
      "android",
      "harmony",
    ]);
    expect(getCompatibleShellsForFrame({ w: 820, h: 1180 })).toEqual(["none", "ipados"]);
    expect(getCompatibleShellsForFrame({ w: 1440, h: 900 })).toContain("macos-inset");
  });

  it("computes positive outer dimensions for all 11 shells including watchos 198x242", () => {
    for (const shell of ALL_FRAME_SHELLS) {
      const outer = getShellOuterDimensions(198, 242, shell);
      expect(outer.width).toBeGreaterThanOrEqual(198);
      expect(outer.height).toBeGreaterThanOrEqual(242);
    }
    expect(WATCHOS_DEFAULT_FRAME_SIZE).toEqual({ width: 198, height: 242 });
    expect(getShellOuterDimensions(198, 242, "watchos")).toEqual({ width: 222, height: 266 });
    expect(getShellOuterDimensions(1440, 900, "macos-window")).toEqual({
      width: 1440,
      height: 934,
    });
    expect(getShellOuterDimensions(1440, 900, "win11")).toEqual({ width: 1440, height: 932 });
    expect(getShellOuterDimensions(1440, 900, "web-safari")).toEqual({
      width: 1440,
      height: 938,
    });
    expect(getShellOuterDimensions(820, 1180, "ipados")).toEqual({ width: 848, height: 1208 });
    expect(getShellOuterDimensions(1440, 900, "none")).toEqual({ width: 1440, height: 900 });
  });

  it("exposes macOS inset safe-area CSS variables", () => {
    const style = getShellSafeAreaStyle("macos-inset");
    expect(style).toMatchObject({
      "--murasaki-safe-top": "38px",
      "--murasaki-traffic-light-width": "78px",
    });
    expect(getShellSafeAreaStyle("win11")).toBeUndefined();
  });
});
