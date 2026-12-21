import { describe, expect, it } from "vitest";
import { computeSmartEdgePath } from "../src/renderer/src/components/canvas/canvas-geometry";

describe("computeSmartEdgePath", () => {
  it("connects right-to-left for horizontally adjacent frames", () => {
    const res = computeSmartEdgePath(
      { x: 0, y: 0, w: 1000, h: 600 },
      { x: 1200, y: 0, w: 1000, h: 600 },
    );
    expect(res.d.startsWith("M 1000 300 C ")).toBe(true);
    expect(res.d.endsWith(", 1200 300")).toBe(true);
    expect(res.labelX).toBe(1100);
    expect(res.labelY).toBe(300);
  });

  it("connects bottom-to-top for vertically stacked frames", () => {
    const res = computeSmartEdgePath(
      { x: 0, y: 0, w: 1000, h: 600 },
      { x: 0, y: 900, w: 1000, h: 600 },
    );
    expect(res.d.startsWith("M 500 600 C ")).toBe(true);
    expect(res.d.endsWith(", 500 900")).toBe(true);
    expect(res.labelX).toBe(500);
    expect(res.labelY).toBe(750);
  });

  it("connects left-to-right when target frame is placed to the left", () => {
    const res = computeSmartEdgePath(
      { x: 1200, y: 0, w: 1000, h: 600 },
      { x: 0, y: 0, w: 1000, h: 600 },
    );
    expect(res.d.startsWith("M 1200 300 C ")).toBe(true);
    expect(res.d.endsWith(", 1000 300")).toBe(true);
    expect(res.labelX).toBe(1100);
    expect(res.labelY).toBe(300);
  });
});
