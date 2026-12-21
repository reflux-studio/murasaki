import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesignSystemRegistryService,
  DesignSystemValidationError,
  resolveWorkspaceDesignSystem,
  TimelineService,
  type TokenExportFormat,
  validateDesignSystemDir,
  WorkspaceService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function createTempDir(prefix = "murasaki-core-tx-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeMinimalDsDir(
  dir: string,
  input: {
    id: string;
    name: string;
    tokens?: unknown;
  },
): Promise<void> {
  await mkdir(path.join(dir, "tokens"), { recursive: true });
  await writeFile(
    path.join(dir, "ds.json"),
    `${JSON.stringify(
      {
        schemaVersion: "1",
        id: input.id,
        name: input.name,
        description: `${input.name} design system`,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  await writeFile(
    path.join(dir, "tokens", "tokens.dtcg.json"),
    `${JSON.stringify(
      input.tokens ?? {
        primitive: {
          color: {
            brand: { $type: "color", $value: "#2563eb" },
            white: { $type: "color", $value: "#ffffff" },
          },
        },
        semantic: {
          bg: { canvas: { $type: "color", $value: "{primitive.color.white}" } },
          accent: { primary: { $type: "color", $value: "{primitive.color.brand}" } },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("TC-06: Global SemVer DS Registry publish serialization & monotonic versions", () => {
  it("serializes concurrent publishes, keeps read-only snapshots, no git tags, and increments past timeline rollback", async () => {
    const homeDir = await createTempDir();
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const timeline = new TimelineService({ homeDir, workspaceService });

    const workspace = await workspaceService.init({ id: "ws-1", name: "WS One" });
    const dsDir = path.join(workspace.sandboxPath, "design-systems", "ink-ui");
    await mkdir(path.join(dsDir, "tokens"), { recursive: true });
    const dsManifest = {
      schemaVersion: "1",
      id: "ink-ui",
      name: "Ink UI",
      description: "Lightweight local design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    await writeFile(
      path.join(dsDir, "ds.json"),
      `${JSON.stringify(dsManifest, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      path.join(dsDir, "tokens", "tokens.dtcg.json"),
      `${JSON.stringify(
        {
          primitive: {
            color: {
              brand: { $type: "color", $value: "#2563eb" },
            },
          },
          semantic: {
            accent: { $type: "color", $value: "{primitive.color.brand}" },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    // Commit the local DS so timeline rollback preserves it.
    const baseline = await timeline.commitMilestone({
      workspaceId: "ws-1",
      type: "system",
      title: "Author ink-ui token",
      summary: "Added lightweight ink-ui design system",
    });

    const [first, second] = await Promise.all([
      registryService.publish({
        workspaceId: "ws-1",
        dsId: "ink-ui",
        bump: "minor",
      }),
      registryService.publish({
        workspaceId: "ws-1",
        dsId: "ink-ui",
        bump: "patch",
      }),
    ]);
    expect([first.version, second.version]).toEqual(["0.1.0", "0.1.1"]);

    for (const version of ["0.1.0", "0.1.1"]) {
      const versionDir = registryService.homeStore.getRegistryDesignSystemVersionDir(
        "ink-ui",
        version,
      );
      expect(existsSync(path.join(versionDir, "ds.json"))).toBe(true);
      const releaseRaw = JSON.parse(
        await readFile(path.join(versionDir, "release.json"), "utf8"),
      ) as {
        dsId?: string;
        name?: string;
        description?: string;
        version?: string;
        publishedAt?: string;
        summary?: unknown;
        title?: unknown;
        notes?: unknown;
      };
      expect(releaseRaw.dsId).toBe("ink-ui");
      expect(releaseRaw.name).toBe("Ink UI");
      expect(releaseRaw.description).toBe("Lightweight local design system");
      expect(releaseRaw.version).toBe(version);
      expect(typeof releaseRaw.publishedAt).toBe("string");
      expect(releaseRaw.summary).toEqual({});
      expect(releaseRaw).not.toHaveProperty("title");
      expect(releaseRaw).not.toHaveProperty("notes");
      const dsMode = (await stat(path.join(versionDir, "ds.json"))).mode & 0o777;
      expect(dsMode).toBe(0o444);
    }

    const registryDsDir = registryService.homeStore.getRegistryDesignSystemDir("ink-ui");
    const registryEntries = await readdir(registryDsDir);
    expect(registryEntries.filter((name) => name.includes(".tmp-"))).toEqual([]);
    expect(registryEntries.sort()).toEqual(["0.1.0", "0.1.1"]);

    // No git tag is ever created in the workspace external git store.
    const gitDir = workspaceService.homeStore.getGitStoreDir("ws-1");
    const tags = (await execFileAsync("git", ["--git-dir", gitDir, "tag", "-l"])).stdout.trim();
    expect(tags).toBe("");

    // Workspace ds.json never stores version metadata.
    const storedManifest = JSON.parse(
      await readFile(path.join(dsDir, "ds.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(storedManifest.version).toBeUndefined();
    expect(storedManifest.currentVersion).toBeUndefined();
    expect(storedManifest.releases).toBeUndefined();

    // Roll timeline back to the baseline snapshot, then publishing still reads the global latest.
    await timeline.restoreSnapshot({ workspaceId: "ws-1", ref: baseline.sha });
    expect(existsSync(path.join(dsDir, "ds.json"))).toBe(true);

    const third = await workspaceService.publishLocalDesignSystem("ws-1", "ink-ui", "patch", {
      title: "Patch release",
      notes: "Fixes spacing token alias.",
    });
    expect(third.version).toBe("0.1.2");
    expect(third.name).toBe("Ink UI");
    expect(third.description).toBe("Lightweight local design system");
    expect(third.summary).toEqual({ title: "Patch release", notes: "Fixes spacing token alias." });
    const published = await registryService.listPublishedVersions("ink-ui");
    expect(published.map((record) => record.version)).toEqual(["0.1.2", "0.1.1", "0.1.0"]);
    expect(published[0]?.summary).toEqual({
      title: "Patch release",
      notes: "Fixes spacing token alias.",
    });
  });
});

describe("TC-07: DesignSystem validation rejects contract violations with no temp residue", () => {
  it("rejects circular/broken aliases, specimen path traversal, and duplicate collection asset ids", async () => {
    const homeDir = await createTempDir();
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const workspace = await workspaceService.init({ id: "ws-bad", name: "Bad DS WS" });
    const dsDir = path.join(workspace.sandboxPath, "design-systems", "bad-ds");

    const writeManifest = async () => {
      await mkdir(dsDir, { recursive: true });
      await writeFile(
        path.join(dsDir, "ds.json"),
        `${JSON.stringify(
          {
            schemaVersion: "1",
            id: "bad-ds",
            name: "Bad DS",
            description: "Invalid design system fixture",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    };

    const resetDsDir = async () => {
      await rm(dsDir, { recursive: true, force: true });
      await writeManifest();
    };

    const expectInvalid = async (
      assertIssues: (issues: Array<{ layer: string; path: string; message: string }>) => void,
    ) => {
      const validation = await validateDesignSystemDir(dsDir);
      expect(validation.valid).toBe(false);
      assertIssues(validation.issues);
      await expect(
        resolveWorkspaceDesignSystem({ workspaceDir: workspace.sandboxPath, homeDir }),
      ).rejects.toBeInstanceOf(DesignSystemValidationError);
      await expect(
        registryService.publish({
          workspaceId: "ws-bad",
          dsId: "bad-ds",
          bump: "minor",
        }),
      ).rejects.toBeInstanceOf(DesignSystemValidationError);
    };

    // 1. Circular alias `{a} -> {b} -> {a}` and broken alias `{nope}`
    await resetDsDir();
    await mkdir(path.join(dsDir, "tokens"), { recursive: true });
    await writeFile(
      path.join(dsDir, "tokens", "tokens.dtcg.json"),
      `${JSON.stringify(
        {
          color: {
            a: { $type: "color", $value: "{color.b}" },
            b: { $type: "color", $value: "{color.a}" },
            nope: { $type: "color", $value: "{color.missing}" },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await expectInvalid((issues) => {
      expect(
        issues.some(
          (issue) =>
            /Circular DTCG token alias detected/.test(issue.message) &&
            issue.message.includes("color.a -> color.b -> color.a"),
        ),
      ).toBe(true);
      expect(issues.some((issue) => /Broken DTCG token alias/.test(issue.message))).toBe(true);
    });

    // 2. `specimen.file` path traversal escaping the DS directory
    await resetDsDir();
    await mkdir(path.join(dsDir, "components"), { recursive: true });
    await writeFile(
      path.join(dsDir, "components", "evil.component.json"),
      `${JSON.stringify(
        {
          id: "evil",
          name: "Evil",
          description: "Specimen path traversal fixture",
          specimen: { file: "../../apps/main/App.tsx", export: "Evil" },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await expectInvalid((issues) => {
      expect(
        issues.some(
          (issue) =>
            issue.path.includes("evil.specimen.file") &&
            /escapes the DesignSystem directory/.test(issue.message),
        ),
      ).toBe(true);
    });

    // 3. Duplicate asset ids inside the same collection
    await resetDsDir();
    await mkdir(path.join(dsDir, "collections", "icons"), { recursive: true });
    await writeFile(
      path.join(dsDir, "collections", "icons", "star.json"),
      `${JSON.stringify({ id: "star", name: "Star", description: "Star icon" }, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      path.join(dsDir, "collections", "icons", "star-duplicate.json"),
      `${JSON.stringify(
        { id: "star", name: "Star Duplicate", description: "Duplicate star icon" },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await expectInvalid((issues) => {
      expect(
        issues.some(
          (issue) =>
            issue.layer === "collections:icons" &&
            /Duplicate asset id "star" in collection "icons"/.test(issue.message),
        ),
      ).toBe(true);
    });

    // No temporary publish directory or published version is left behind.
    const registryDsDir = registryService.homeStore.getRegistryDesignSystemDir("bad-ds");
    if (existsSync(registryDsDir)) {
      const entries = await readdir(registryDsDir);
      expect(entries.filter((name) => name.includes(".tmp-"))).toEqual([]);
      expect(entries).toEqual([]);
    }
    expect(existsSync(registryDsDir) ? await readdir(registryDsDir) : []).toEqual([]);
  });
});

describe("TC-21: DTCG Token export in all 5 target formats", () => {
  it("exports workspace merged tokens and a pinned Registry DS snapshot as css/tailwind/swiftui/compose/qss", async () => {
    const homeDir = await createTempDir();
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const seedWorkspace = await workspaceService.init({
      id: "ws-tokens-seed",
      name: "Tokens Seed",
    });
    const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "ext-ds");

    await writeMinimalDsDir(sourceDir, {
      id: "ext-ds",
      name: "Ext DS",
      tokens: {
        primitive: {
          color: {
            ext: { $type: "color", $value: "#7c3aed" },
            white: { $type: "color", $value: "#ffffff" },
          },
          space: { sm: { $type: "dimension", $value: "8px" } },
        },
        semantic: {
          bg: { canvas: { $type: "color", $value: "{primitive.color.white}" } },
          text: {
            primary: { $type: "color", $value: "#111827" },
            onAccent: { $type: "color", $value: "{primitive.color.white}" },
          },
          accent: { primary: { $type: "color", $value: "{primitive.color.ext}" } },
        },
        component: {
          button: { radius: { $type: "borderRadius", $value: "6px" } },
        },
      },
    });
    const release = await registryService.publish({
      workspaceId: seedWorkspace.id,
      dsId: "ext-ds",
      bump: "minor",
      title: "Initial",
    });
    expect(release.version).toBe("0.1.0");

    const workspace = await workspaceService.init({
      id: "ws-tokens",
      name: "Tokens WS",
      designSystems: [{ id: "ext-ds", version: "0.1.0" }],
    });

    const localDsDir = path.join(workspace.sandboxPath, "design-systems", "brand");
    await mkdir(path.join(localDsDir, "tokens"), { recursive: true });
    await writeFile(
      path.join(localDsDir, "ds.json"),
      `${JSON.stringify(
        {
          schemaVersion: "1",
          id: "brand",
          name: "Brand",
          description: "Local brand tokens",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await writeFile(
      path.join(localDsDir, "tokens", "tokens.dtcg.json"),
      `${JSON.stringify(
        {
          primitive: {
            color: {
              brand: { $type: "color", $value: "#0ea5e9" },
            },
            space: { sm: { $type: "dimension", $value: "8px" } },
          },
          semantic: {
            accent: { brand: { $type: "color", $value: "{primitive.color.brand}" } },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const cases: Array<{ format: TokenExportFormat; marker: string }> = [
      { format: "css", marker: ":root" },
      { format: "tailwind", marker: "@theme" },
      { format: "swiftui", marker: "Color(" },
      { format: "compose", marker: "val " },
      { format: "qss", marker: "QWidget" },
    ];

    for (const { format, marker } of cases) {
      const merged = await workspaceService.exportTokens("ws-tokens", format);
      expect(merged.length).toBeGreaterThan(0);
      expect(merged).toContain(marker);

      const pinned = await workspaceService.exportTokens("ws-tokens", format, {
        dsId: "ext-ds",
        version: "0.1.0",
      });
      expect(pinned.length).toBeGreaterThan(0);
      expect(pinned).toContain(marker);
    }

    // Alias resolution is reflected in exported CSS variables.
    const css = await workspaceService.exportTokens("ws-tokens", "css");
    expect(css).toContain("--semantic-accent-brand: #0ea5e9;");
  });
});
