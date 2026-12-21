import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceService, writeStarterLocalDesignSystem } from "../src/index.js";

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-local-ds-release-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("Centralized local DesignSystem target resolution & deterministic release preview", () => {
  it("resolves local DS targets, previews snapshot diffs, and auto-fills publish summaries", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "ws-release", name: "Release WS" });
    const dsDir = path.join(workspace.sandboxPath, "design-systems", "ink");
    await writeStarterLocalDesignSystem(dsDir, {
      id: "ink",
      name: "Ink UI",
      description: "Ink design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    expect(await workspaceService.listLocalDesignSystemIds("ws-release")).toEqual(["ink"]);
    const target = await workspaceService.resolveLocalDesignSystemTarget("ws-release");
    expect(target).toMatchObject({ workspaceId: "ws-release", dsId: "ink", dsDir });

    const firstPreview = await workspaceService.previewLocalDesignSystemRelease("ws-release");
    expect(firstPreview.dsId).toBe("ink");
    expect(firstPreview.latestVersion).toBeNull();
    expect(firstPreview.nextVersion).toBe("0.1.0");
    expect(firstPreview.recommendedBump).toBe("minor");
    expect(firstPreview.title).toBe("Ink UI 首次发布");
    expect(firstPreview.notes).toContain("新增资产");

    const firstPublished = await workspaceService.publishLocalDesignSystem(
      "ws-release",
      "ink",
      "minor",
    );
    expect(firstPublished.summary).toEqual({
      title: firstPreview.title,
      notes: firstPreview.notes,
    });

    const tokensPath = path.join(dsDir, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      primitive: { color: { blue600: { $value: string } } };
    };
    tokens.primitive.color.blue600.$value = "#0f766e";
    await writeFile(tokensPath, `${JSON.stringify(tokens, null, 2)}\n`, "utf8");

    const patchPreview = await workspaceService.previewLocalDesignSystemRelease(
      "ws-release",
      "ink",
      "patch",
    );
    expect(patchPreview.latestVersion).toBe("0.1.0");
    expect(patchPreview.nextVersion).toBe("0.1.1");
    expect(patchPreview.recommendedBump).toBe("patch");
    expect(patchPreview.notes).toContain("Token 变更");

    const secondPublished = await workspaceService.publishLocalDesignSystem(
      "ws-release",
      "ink",
      "patch",
      { title: "Brand token refresh" },
    );
    expect(secondPublished.summary).toEqual({
      title: "Brand token refresh",
      notes: patchPreview.notes,
    });

    await writeStarterLocalDesignSystem(
      path.join(workspace.sandboxPath, "design-systems", "beta"),
      {
        id: "beta",
        name: "Beta DS",
        description: "Second local DS",
        createdAt: "2026-01-02T00:00:00.000Z",
      },
    );
    expect(await workspaceService.listLocalDesignSystemIds("ws-release")).toEqual(["beta", "ink"]);
    await expect(
      workspaceService.resolveLocalDesignSystemTarget("ws-release"),
    ).rejects.toMatchObject({ code: "AMBIGUOUS_DESIGN_SYSTEM" });
    const explicitTarget = await workspaceService.resolveLocalDesignSystemTarget(
      "ws-release",
      "beta",
    );
    expect(explicitTarget.dsId).toBe("beta");
  });
});
