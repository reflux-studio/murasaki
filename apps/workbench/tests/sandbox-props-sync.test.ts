import { describe, expect, it } from "vitest";
import { shouldPostSetProps } from "../src/renderer/src/components/sandbox-props-sync.js";

describe("SandboxRenderer set-props guard (A-01)", () => {
  it("never streams empty props to direct-src mounts while still updating managed targets", () => {
    expect(shouldPostSetProps(false, {})).toBe(false);
    expect(shouldPostSetProps(false, { section: "colors" })).toBe(true);
    expect(shouldPostSetProps(true, {})).toBe(true);
    expect(shouldPostSetProps(true, { label: "Submit" })).toBe(true);
  });
});
