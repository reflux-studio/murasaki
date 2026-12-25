import { describe, expect, it } from "vitest";
import { auditCanvasDocumentLayout } from "../src/audit/canvas-layout-audit.js";
import type { CanvasDocument } from "../src/schemas/canvas.js";

function baseDoc(overrides: Partial<CanvasDocument> = {}): CanvasDocument {
  return {
    schemaVersion: "1",
    pages: [{ id: "main", name: "Main" }],
    groups: {},
    frames: {},
    edges: [],
    notes: {},
    ...overrides,
  };
}

describe("auditCanvasDocumentLayout", () => {
  it("flags tight stacked groups that crowd the lower group header", () => {
    const doc = baseDoc({
      groups: {
        g1: { page: "main", title: "Home", kind: "flow", frames: ["f1"] },
        g2: { page: "main", title: "Canvas", kind: "flow", frames: ["f2"] },
      },
      frames: {
        f1: {
          page: "main",
          title: "Home",
          file: "apps/main/src/pages/Home.tsx",
          x: 0,
          y: 0,
          w: 1440,
          h: 900,
        },
        f2: {
          page: "main",
          title: "Canvas",
          file: "apps/main/src/pages/Canvas.tsx",
          x: 0,
          y: 1000,
          w: 1440,
          h: 900,
        },
      },
    });
    const warnings = auditCanvasDocumentLayout(doc);
    expect(warnings.some((w) => w.kind === "group-overlap")).toBe(true);
  });

  it("allows free-form vertical/zigzag layouts with healthy clearance", () => {
    const doc = baseDoc({
      groups: {
        g1: { page: "main", title: "Flow", kind: "flow", frames: ["f1", "f2", "f3"] },
        g2: { page: "main", title: "Settings", kind: "flow", frames: ["f4"] },
      },
      frames: {
        f1: { page: "main", title: "Step 1", file: "a.tsx", x: 0, y: 0, w: 800, h: 600 },
        f2: { page: "main", title: "Step 2", file: "b.tsx", x: 960, y: 200, w: 800, h: 600 },
        f3: {
          page: "main",
          title: "Step 3 (Right-to-Left)",
          file: "c.tsx",
          x: 0,
          y: 920,
          w: 800,
          h: 600,
        },
        f4: { page: "main", title: "Settings", file: "d.tsx", x: 0, y: 1800, w: 800, h: 600 },
      },
    });
    expect(auditCanvasDocumentLayout(doc)).toEqual([]);
  });

  it("detects overlapping frames and missing group references", () => {
    const doc = baseDoc({
      groups: {
        g1: { page: "main", title: "G1", kind: "flow", frames: ["f1", "ghost"] },
      },
      frames: {
        f1: { page: "main", title: "F1", file: "a.tsx", x: 0, y: 0, w: 400, h: 300 },
        f2: { page: "main", title: "F2", file: "b.tsx", x: 350, y: 100, w: 400, h: 300 },
      },
    });
    const warnings = auditCanvasDocumentLayout(doc);
    expect(warnings.map((w) => w.kind).sort()).toEqual(["frame-overlap", "group-missing-frame"]);
  });
});
