import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI_BIN = path.resolve(import.meta.dirname, "../dist/bin.js");

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runCliCommand(homeDir: string, args: string[]): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      env: {
        ...process.env,
        MURASAKI_HOME: homeDir,
      },
      maxBuffer: 10 * 1024 * 1024,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeRichDs(dir: string, input: { id: string; name: string }): Promise<void> {
  await writeJson(path.join(dir, "ds.json"), {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: `${input.name} local design system`,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(dir, "tokens", "tokens.dtcg.json"), {
    primitive: {
      color: {
        blue600: { $type: "color", $value: "#2563eb" },
        white: { $type: "color", $value: "#ffffff" },
      },
      radius: {
        md: { $type: "borderRadius", $value: "8px" },
      },
    },
    semantic: {
      bg: {
        canvas: { $type: "color", $value: "{primitive.color.white}" },
      },
      text: {
        primary: { $type: "color", $value: "#111827" },
        onAccent: { $type: "color", $value: "{primitive.color.white}" },
      },
      accent: {
        primary: { $type: "color", $value: "{primitive.color.blue600}" },
      },
    },
    component: {
      button: {
        radius: { $type: "borderRadius", $value: "{primitive.radius.md}" },
      },
    },
  });
  await writeJson(path.join(dir, "components", "btn.component.json"), {
    id: "btn",
    name: "Button",
    category: "actions",
    description: "Primary button component",
    specimen: { file: "code/Button.tsx", export: "Button" },
    props: [
      {
        name: "variant",
        type: '"solid" | "ghost"',
        default: '"solid"',
        description: "Visual variant",
      },
    ],
    usage: {
      whenToUse: ["Primary action"],
      whenNotToUse: ["Route navigation"],
      instead: [],
    },
  });
  await mkdir(path.join(dir, "code"), { recursive: true });
  await writeFile(
    path.join(dir, "code", "Button.tsx"),
    "export function Button() { return <button>OK</button>; }\n",
    "utf8",
  );
  await writeJson(path.join(dir, "patterns", "index.json"), {
    patterns: [
      {
        id: "hero-grid",
        name: "Hero Grid",
        description: "Landing hero pattern",
        slots: [
          { name: "header", required: true, description: "Top header" },
          { name: "body", required: true, description: "Body content" },
        ],
        triggers: ["scroll"],
        components: ["btn"],
      },
    ],
  });
}

async function writeMinimalDs(dir: string, input: { id: string; name: string }): Promise<void> {
  await writeJson(path.join(dir, "ds.json"), {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: `${input.name} local design system`,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(dir, "tokens", "tokens.dtcg.json"), {
    primitive: {
      color: {
        brand: { $type: "color", $value: "#2563eb" },
      },
    },
    semantic: {
      accent: { primary: { $type: "color", $value: "{primitive.color.brand}" } },
    },
  });
}

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-cli-test-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Seam 1: Murasaki CLI DesignSystem Registry lifecycle (real fs + real registry)", () => {
  it("validates, publishes, lists, inspects, diffs, queries, and exports all 5 token formats", async () => {
    const homeDir = await createTempHome();
    const initRes = await runCliCommand(homeDir, [
      "workspace",
      "init",
      "ws-ds",
      "--name",
      "DS Source",
      "--json",
    ]);
    expect(initRes.exitCode).toBe(0);
    const dsDir = path.join(homeDir, "workspaces", "ws-ds", "design-systems", "ink-ui");
    await writeRichDs(dsDir, { id: "ink-ui", name: "Ink UI" });

    const validateRes = await runCliCommand(homeDir, [
      "ds",
      "validate",
      "--workspace",
      "ws-ds",
      "--ds",
      "ink-ui",
      "--json",
    ]);
    expect(validateRes.exitCode).toBe(0);
    expect(JSON.parse(validateRes.stdout)).toMatchObject({ ok: true, valid: true });

    const publish1 = await runCliCommand(homeDir, [
      "ds",
      "publish",
      "--workspace",
      "ws-ds",
      "--ds",
      "ink-ui",
      "--bump",
      "minor",
      "--json",
    ]);
    expect(publish1.exitCode).toBe(0);
    const publish1Json = JSON.parse(publish1.stdout) as {
      ok: boolean;
      release: { dsId: string; version: string; summary: { title?: string; notes?: string } };
    };
    expect(publish1Json.release.dsId).toBe("ink-ui");
    expect(publish1Json.release.version).toBe("0.1.0");
    expect(publish1Json.release.summary.title).toBe("Ink UI 首次发布");

    const tokensPath = path.join(dsDir, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: Record<string, unknown>;
    };
    tokens.semantic.elevated = {
      $type: "color",
      $value: "{primitive.color.blue600}",
    };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));

    const publish2 = await runCliCommand(homeDir, [
      "ds",
      "publish",
      "--workspace",
      "ws-ds",
      "--bump",
      "minor",
      "--title",
      "Add elevated token",
      "--notes",
      "Adds semantic.elevated",
      "--json",
    ]);
    expect(publish2.exitCode).toBe(0);
    const publish2Json = JSON.parse(publish2.stdout) as {
      release: { version: string; summary: { title?: string; notes?: string } };
    };
    expect(publish2Json.release.version).toBe("0.2.0");
    expect(publish2Json.release.summary.title).toBe("Add elevated token");
    expect(publish2Json.release.summary.notes).toBe("Adds semantic.elevated");

    const listRegistry = await runCliCommand(homeDir, ["ds", "list", "--json"]);
    expect(listRegistry.exitCode).toBe(0);
    const listRegistryJson = JSON.parse(listRegistry.stdout) as {
      designSystems: Array<{ dsId: string; latestVersion: string }>;
    };
    expect(listRegistryJson.designSystems).toEqual(
      expect.arrayContaining([expect.objectContaining({ dsId: "ink-ui", latestVersion: "0.2.0" })]),
    );

    const listLocal = await runCliCommand(homeDir, [
      "ds",
      "list",
      "--workspace",
      "ws-ds",
      "--json",
    ]);
    expect(listLocal.exitCode).toBe(0);
    const listLocalJson = JSON.parse(listLocal.stdout) as {
      designSystems: Array<{ dsId: string; valid: boolean }>;
    };
    expect(listLocalJson.designSystems).toEqual(
      expect.arrayContaining([expect.objectContaining({ dsId: "ink-ui", valid: true })]),
    );

    const inspectV1 = await runCliCommand(homeDir, [
      "ds",
      "inspect",
      "ink-ui",
      "--version",
      "0.1.0",
      "--json",
    ]);
    expect(inspectV1.exitCode).toBe(0);
    const inspectV1Json = JSON.parse(inspectV1.stdout) as {
      version: string;
      source: string;
      snapshot: { assets: Array<{ id: string }> };
    };
    expect(inspectV1Json.version).toBe("0.1.0");
    expect(inspectV1Json.source).toBe("registry");
    expect(inspectV1Json.snapshot.assets.map((a) => a.id)).toContain("btn");

    const inspectLocal = await runCliCommand(homeDir, [
      "ds",
      "inspect",
      "ink-ui",
      "--workspace",
      "ws-ds",
      "--json",
    ]);
    expect(inspectLocal.exitCode).toBe(0);
    const inspectLocalJson = JSON.parse(inspectLocal.stdout) as {
      source: string;
      snapshot: { tokens: { semantic: Record<string, unknown> } };
    };
    expect(inspectLocalJson.source).toBe("local");
    expect(inspectLocalJson.snapshot.tokens.semantic.elevated).toBeDefined();

    const diffRegistry = await runCliCommand(homeDir, [
      "ds",
      "diff",
      "ink-ui",
      "0.1.0",
      "0.2.0",
      "--json",
    ]);
    expect(diffRegistry.exitCode).toBe(0);
    const diffRegistryJson = JSON.parse(diffRegistry.stdout) as {
      diff: { tokens: { added: string[] }; recommendedBump: string };
    };
    expect(diffRegistryJson.diff.tokens.added).toContain("semantic.elevated");
    expect(diffRegistryJson.diff.recommendedBump).toBe("minor");

    const diffLocal = await runCliCommand(homeDir, [
      "ds",
      "diff",
      "ink-ui",
      "--workspace",
      "ws-ds",
      "--from",
      "0.1.0",
      "--json",
    ]);
    expect(diffLocal.exitCode).toBe(0);
    const diffLocalJson = JSON.parse(diffLocal.stdout) as {
      toVersion: string;
      diff: { tokens: { added: string[] } };
    };
    expect(diffLocalJson.toVersion).toBe("local");
    expect(diffLocalJson.diff.tokens.added).toContain("semantic.elevated");

    const queryRes = await runCliCommand(homeDir, [
      "ds",
      "query",
      "--workspace",
      "ws-ds",
      "--ds",
      "ink-ui",
      "--collection",
      "patterns",
      "--kind",
      "asset",
      "--query",
      "hero",
      "--json",
    ]);
    expect(queryRes.exitCode).toBe(0);
    const queryJson = JSON.parse(queryRes.stdout) as {
      count: number;
      items: Array<{ id: string; kind: string }>;
    };
    expect(queryJson.count).toBeGreaterThanOrEqual(1);
    expect(queryJson.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "hero-grid", kind: "asset" })]),
    );

    const formatMarkers: Record<string, string> = {
      css: ":root",
      tailwind: "@theme",
      swiftui: "public enum MurasakiTokens",
      compose: "object MurasakiTokens",
      qss: "QWidget",
    };
    for (const [format, marker] of Object.entries(formatMarkers)) {
      const exportRes = await runCliCommand(homeDir, [
        "ds",
        "export-tokens",
        "ink-ui",
        "--version",
        "0.1.0",
        "--format",
        format,
        "--json",
      ]);
      expect(exportRes.exitCode, `format ${format}`).toBe(0);
      const exportJson = JSON.parse(exportRes.stdout) as { output: string; format: string };
      expect(exportJson.format).toBe(format);
      expect(exportJson.output).toContain(marker);
    }
  });
});

describe("Seam 1b: Murasaki CLI Workspace lifecycle & Preview commands", () => {
  it("executes all 19 workspace subcommands and 4 preview subcommands with --json", async () => {
    const homeDir = await createTempHome();
    const exportOut = path.join(homeDir, "exported-workspace");
    const captureOut = path.join(homeDir, "captures");

    // Seed a local DesignSystem and publish it via CLI.
    const initSource = await runCliCommand(homeDir, [
      "workspace",
      "init",
      "ws-ds",
      "--name",
      "DS Source",
      "--json",
    ]);
    expect(initSource.exitCode).toBe(0);
    const sourceDsDir = path.join(homeDir, "workspaces", "ws-ds", "design-systems", "ink-ui");
    await writeMinimalDs(sourceDsDir, { id: "ink-ui", name: "Ink UI" });

    expect(
      (
        await runCliCommand(homeDir, [
          "ds",
          "publish",
          "--workspace",
          "ws-ds",
          "--ds",
          "ink-ui",
          "--bump",
          "minor",
          "--json",
        ])
      ).exitCode,
    ).toBe(0);

    const tokensPath = path.join(sourceDsDir, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: Record<string, unknown>;
    };
    tokens.semantic.elevated = {
      $type: "color",
      $value: "{primitive.color.brand}",
    };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));
    expect(
      (
        await runCliCommand(homeDir, [
          "ds",
          "publish",
          "--workspace",
          "ws-ds",
          "--bump",
          "minor",
          "--json",
        ])
      ).exitCode,
    ).toBe(0);

    const initDemo = await runCliCommand(homeDir, [
      "workspace",
      "init",
      "ws-demo",
      "--name",
      "Demo Workspace",
      "--description",
      "Workspace lifecycle fixture",
      "--ds",
      "ink-ui",
      "--ds-version",
      "0.1.0",
      "--json",
    ]);
    expect(initDemo.exitCode).toBe(0);
    const initDemoJson = JSON.parse(initDemo.stdout) as {
      workspace: {
        id: string;
        sandboxPath: string;
        designSystems: Array<{ id: string; version: string }>;
      };
    };
    expect(initDemoJson.workspace.id).toBe("ws-demo");
    expect(initDemoJson.workspace.designSystems).toEqual([{ id: "ink-ui", version: "0.1.0" }]);
    expect(existsSync(path.join(initDemoJson.workspace.sandboxPath, "workspace.json"))).toBe(true);

    const listRes = await runCliCommand(homeDir, ["workspace", "list", "--json"]);
    expect(listRes.exitCode).toBe(0);
    const listJson = JSON.parse(listRes.stdout) as { workspaces: Array<{ id: string }> };
    expect(listJson.workspaces.map((w) => w.id)).toEqual(
      expect.arrayContaining(["ws-ds", "ws-demo"]),
    );

    const inspectRes = await runCliCommand(homeDir, ["workspace", "inspect", "ws-demo", "--json"]);
    expect(inspectRes.exitCode).toBe(0);
    const inspectJson = JSON.parse(inspectRes.stdout) as {
      inspection: { manifest: { id: string; name: string } };
      designSystem: { snapshot: { assets: unknown[] } };
    };
    expect(inspectJson.inspection.manifest.id).toBe("ws-demo");
    expect(Array.isArray(inspectJson.designSystem.snapshot.assets)).toBe(true);

    const renameRes = await runCliCommand(homeDir, [
      "workspace",
      "rename",
      "ws-demo",
      "Demo Renamed",
      "--json",
    ]);
    expect(renameRes.exitCode).toBe(0);
    expect((JSON.parse(renameRes.stdout) as { workspace: { name: string } }).workspace.name).toBe(
      "Demo Renamed",
    );

    const duplicateRes = await runCliCommand(homeDir, [
      "workspace",
      "duplicate",
      "ws-demo",
      "--id",
      "ws-demo-copy",
      "--name",
      "Demo Copy",
      "--json",
    ]);
    expect(duplicateRes.exitCode).toBe(0);
    expect((JSON.parse(duplicateRes.stdout) as { workspace: { id: string } }).workspace.id).toBe(
      "ws-demo-copy",
    );

    const trashRes = await runCliCommand(homeDir, ["workspace", "trash", "ws-demo-copy", "--json"]);
    expect(trashRes.exitCode).toBe(0);
    expect(
      (JSON.parse(trashRes.stdout) as { workspace: { trashedAt?: string } }).workspace.trashedAt,
    ).toBeTruthy();

    const trashedList = await runCliCommand(homeDir, [
      "workspace",
      "list",
      "--trash",
      "trashed",
      "--json",
    ]);
    expect(trashedList.exitCode).toBe(0);
    expect(
      (JSON.parse(trashedList.stdout) as { workspaces: Array<{ id: string }> }).workspaces.map(
        (w) => w.id,
      ),
    ).toContain("ws-demo-copy");

    const restoreRes = await runCliCommand(homeDir, [
      "workspace",
      "restore",
      "ws-demo-copy",
      "--json",
    ]);
    expect(restoreRes.exitCode).toBe(0);
    expect(
      (JSON.parse(restoreRes.stdout) as { workspace: { trashedAt?: string } }).workspace.trashedAt,
    ).toBeUndefined();

    const deleteRes = await runCliCommand(homeDir, [
      "workspace",
      "delete",
      "ws-demo-copy",
      "--json",
    ]);
    expect(deleteRes.exitCode).toBe(0);
    expect((JSON.parse(deleteRes.stdout) as { result: { deleted: boolean } }).result.deleted).toBe(
      true,
    );

    const createAppRes = await runCliCommand(homeDir, [
      "workspace",
      "create-app",
      "ws-demo",
      "--id",
      "web",
      "--name",
      "Web App",
      "--targets",
      "web-desktop",
      "--ds",
      "ink-ui",
      "--json",
    ]);
    expect(createAppRes.exitCode).toBe(0);
    expect(
      (JSON.parse(createAppRes.stdout) as { result: { app: { id: string } } }).result.app.id,
    ).toBe("web");

    const updateAppRes = await runCliCommand(homeDir, [
      "workspace",
      "update-app",
      "ws-demo",
      "web",
      "--name",
      "Web Console",
      "--targets",
      "web-desktop,responsive",
      "--ds",
      "ink-ui",
      "--json",
    ]);
    expect(updateAppRes.exitCode).toBe(0);
    const updateAppJson = JSON.parse(updateAppRes.stdout) as {
      result: { app: { name: string; targets: string[] } };
    };
    expect(updateAppJson.result.app.name).toBe("Web Console");
    expect(updateAppJson.result.app.targets).toEqual(["web-desktop", "responsive"]);

    const deleteAppRes = await runCliCommand(homeDir, [
      "workspace",
      "delete-app",
      "ws-demo",
      "web",
      "--json",
    ]);
    expect(deleteAppRes.exitCode).toBe(0);
    expect(
      (JSON.parse(deleteAppRes.stdout) as { result: { apps: unknown[] } }).result.apps,
    ).toEqual([]);

    const recreateAppRes = await runCliCommand(homeDir, [
      "workspace",
      "create-app",
      "ws-demo",
      "--id",
      "web",
      "--name",
      "Web App",
      "--targets",
      "web-desktop",
      "--ds",
      "ink-ui",
      "--json",
    ]);
    expect(recreateAppRes.exitCode).toBe(0);

    const commitRes = await runCliCommand(homeDir, [
      "workspace",
      "commit",
      "ws-demo",
      "--type",
      "page",
      "--title",
      "Add Web App",
      "--summary",
      "Initial web app shell",
      "--pages",
      "HomePage",
      "--system",
      "ink-ui",
      "--json",
    ]);
    expect(commitRes.exitCode).toBe(0);
    const commitJson = JSON.parse(commitRes.stdout) as {
      milestone: { sha: string; type: string; title: string };
    };
    expect(commitJson.milestone.type).toBe("page");
    expect(commitJson.milestone.title).toBe("Add Web App");

    const timelineRes = await runCliCommand(homeDir, [
      "workspace",
      "timeline",
      "ws-demo",
      "--json",
    ]);
    expect(timelineRes.exitCode).toBe(0);
    const timelineJson = JSON.parse(timelineRes.stdout) as {
      timeline: { milestones: Array<{ title: string }> };
    };
    expect(timelineJson.timeline.milestones.map((m) => m.title)).toContain("Add Web App");

    const restoreSnapshotRes = await runCliCommand(homeDir, [
      "workspace",
      "restore-snapshot",
      "ws-demo",
      commitJson.milestone.sha,
      "--json",
    ]);
    expect(restoreSnapshotRes.exitCode).toBe(0);
    expect(
      (JSON.parse(restoreSnapshotRes.stdout) as { result: { restoredSha: string } }).result
        .restoredSha,
    ).toBe(commitJson.milestone.sha);

    const unbindRes = await runCliCommand(homeDir, [
      "workspace",
      "unbind-ds",
      "ws-demo",
      "ink-ui",
      "--json",
    ]);
    expect(unbindRes.exitCode).toBe(0);
    expect(
      (JSON.parse(unbindRes.stdout) as { result: { designSystems: unknown[] } }).result
        .designSystems,
    ).toEqual([]);

    const bindRes = await runCliCommand(homeDir, [
      "workspace",
      "bind-ds",
      "ws-demo",
      "ink-ui",
      "--version",
      "0.1.0",
      "--json",
    ]);
    expect(bindRes.exitCode).toBe(0);
    expect(
      (JSON.parse(bindRes.stdout) as { result: { designSystems: Array<{ version: string }> } })
        .result.designSystems[0]?.version,
    ).toBe("0.1.0");

    const upgradeRes = await runCliCommand(homeDir, [
      "workspace",
      "upgrade-ds",
      "ws-demo",
      "ink-ui",
      "0.2.0",
      "--json",
    ]);
    expect(upgradeRes.exitCode).toBe(0);
    expect(
      (JSON.parse(upgradeRes.stdout) as { result: { toVersion: string } }).result.toVersion,
    ).toBe("0.2.0");

    const checkRes = await runCliCommand(homeDir, [
      "workspace",
      "check",
      "ws-demo",
      "--skip-runtime",
      "--json",
    ]);
    expect(checkRes.exitCode).toBe(0);
    const checkJson = JSON.parse(checkRes.stdout) as {
      report: { floor: { syntaxErrors: unknown[] }; workspaceId: string };
    };
    expect(checkJson.report.workspaceId).toBe("ws-demo");
    expect(checkJson.report.floor.syntaxErrors).toEqual([]);

    const exportRes = await runCliCommand(homeDir, [
      "workspace",
      "export",
      "ws-demo",
      "--out",
      exportOut,
      "--json",
    ]);
    expect(exportRes.exitCode).toBe(0);
    expect(existsSync(path.join(exportOut, "workspace.json"))).toBe(true);
    expect(existsSync(path.join(exportOut, ".git"))).toBe(false);
    expect(existsSync(path.join(exportOut, "HANDOFF.json"))).toBe(true);

    const startRes = await runCliCommand(homeDir, ["preview", "start", "ws-demo", "--json"]);
    expect(startRes.exitCode).toBe(0);
    const startJson = JSON.parse(startRes.stdout) as {
      server: { workspaceId: string; url: string };
    };
    expect(startJson.server.workspaceId).toBe("ws-demo");
    expect(startJson.server.url).toContain("/s/ws-demo");

    const statusRes = await runCliCommand(homeDir, ["preview", "status", "ws-demo", "--json"]);
    expect(statusRes.exitCode).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as {
      servers: Array<{ workspaceId: string }>;
    };
    expect(statusJson.servers.map((s) => s.workspaceId)).toContain("ws-demo");

    const captureRes = await runCliCommand(homeDir, [
      "preview",
      "capture",
      "ws-demo",
      "--out",
      captureOut,
      "--route",
      "/",
      "--json",
    ]);
    expect(captureRes.exitCode).toBe(0);
    const captureJson = JSON.parse(captureRes.stdout) as {
      capture: { screenshots: Array<{ filePath: string }> };
    };
    expect(captureJson.capture.screenshots).toHaveLength(2);
    for (const shot of captureJson.capture.screenshots) {
      expect(existsSync(shot.filePath)).toBe(true);
    }

    const stopRes = await runCliCommand(homeDir, ["preview", "stop", "ws-demo", "--json"]);
    expect(stopRes.exitCode).toBe(0);
    expect((JSON.parse(stopRes.stdout) as { ok: boolean }).ok).toBe(true);
  }, 180_000);

  it("removes legacy top-level project/commit/timeline/check commands and exposes exactly workspace/ds/preview groups", async () => {
    const homeDir = await createTempHome();
    const rootHelp = await runCliCommand(homeDir, ["--help"]);
    expect(rootHelp.exitCode).toBe(0);
    const workspaceHelp = await runCliCommand(homeDir, ["workspace", "--help"]);
    expect(workspaceHelp.exitCode).toBe(0);
    const dsHelp = await runCliCommand(homeDir, ["ds", "--help"]);
    expect(dsHelp.exitCode).toBe(0);
    const previewHelp = await runCliCommand(homeDir, ["preview", "--help"]);
    expect(previewHelp.exitCode).toBe(0);

    const rootCommands = ["workspace", "ds", "preview"];
    for (const name of rootCommands) {
      expect(rootHelp.stdout).toMatch(new RegExp(`^\\s{2}${name}\\b`, "m"));
    }
    for (const forbidden of ["project", "commit", "timeline", "restore", "check"]) {
      expect(rootHelp.stdout).not.toMatch(new RegExp(`^\\s{2}${forbidden}\\b`, "m"));
    }

    const workspaceSubcommands = [
      "init",
      "list",
      "inspect",
      "rename",
      "duplicate",
      "trash",
      "restore",
      "delete",
      "create-app",
      "update-app",
      "delete-app",
      "bind-ds",
      "unbind-ds",
      "upgrade-ds",
      "timeline",
      "commit",
      "restore-snapshot",
      "check",
      "export",
    ];
    const dsSubcommands = [
      "list",
      "inspect",
      "validate",
      "publish",
      "query",
      "diff",
      "export-tokens",
    ];
    const previewSubcommands = ["start", "stop", "status", "capture"];
    for (const name of workspaceSubcommands) {
      expect(workspaceHelp.stdout).toMatch(new RegExp(`^\\s{2}${name}\\b`, "m"));
    }
    for (const name of dsSubcommands) {
      expect(dsHelp.stdout).toMatch(new RegExp(`^\\s{2}${name}\\b`, "m"));
    }
    for (const name of previewSubcommands) {
      expect(previewHelp.stdout).toMatch(new RegExp(`^\\s{2}${name}\\b`, "m"));
    }
    expect(workspaceSubcommands).toHaveLength(19);
    expect(dsSubcommands).toHaveLength(7);
    expect(previewSubcommands).toHaveLength(4);

    const legacyProject = await runCliCommand(homeDir, ["project", "list", "--json"]);
    expect(legacyProject.exitCode).not.toBe(0);
  });

  it("benchmark reset.mjs passes Node syntax check and contains zero legacy service symbols", async () => {
    const resetPath = path.resolve(
      import.meta.dirname,
      "../../../benchmarks/b2b-admin-10pages/reset.mjs",
    );
    const { stdout } = await execFileAsync(process.execPath, ["--check", resetPath]);
    expect(stdout).toBe("");
    const source = await readFile(resetPath, "utf8");
    expect(source).toContain("WorkspaceService");
    for (const forbidden of [
      ["Project", "Service"].join(""),
      ["DesignSystem", "Service"].join(""),
      ["SummaryGenerator", "Service"].join(""),
      ["Asset", "Kind"].join(""),
      ["asset", "Kind"].join(""),
      ["project", "Id"].join(""),
      ["project", "Service"].join(""),
    ]) {
      expect(source).not.toContain(forbidden);
    }
    const dts = await readFile(resetPath.replace(/\.mjs$/, ".d.mts"), "utf8");
    expect(dts).not.toContain(["project", "Id"].join(""));
    expect(dts).toContain("workspaceId");
  });
});
