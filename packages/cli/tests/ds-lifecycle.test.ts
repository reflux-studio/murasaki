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

async function runGit(homeDir: string, dsId: string, cwd: string, args: string[]): Promise<string> {
  const gitDir = path.join(homeDir, "git-stores", `design-system-${dsId}.git`);
  const { stdout } = await execFileAsync(
    "git",
    ["--git-dir", gitDir, "--work-tree", cwd, ...args],
    { cwd },
  );
  return stdout.trim();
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

describe("Seam 1: Murasaki CLI DesignSystem lifecycle (real fs + real git)", () => {
  it("initializes multiple isolated DesignSystem sandboxes with independent git repos", async () => {
    const homeDir = await createTempHome();

    const initAcme = await runCliCommand(homeDir, [
      "ds",
      "init",
      "acme-ds",
      "--name",
      "Acme Design System",
      "--description",
      "B-end SaaS system",
      "--json",
    ]);
    expect(initAcme.exitCode).toBe(0);
    const acmePayload = JSON.parse(initAcme.stdout) as {
      ok: boolean;
      designSystem: { id: string; sandboxPath: string; currentVersion: string | null };
    };
    expect(acmePayload.ok).toBe(true);
    expect(acmePayload.designSystem.id).toBe("acme-ds");
    expect(acmePayload.designSystem.currentVersion).toBeNull();
    expect(existsSync(path.join(acmePayload.designSystem.sandboxPath, ".git"))).toBe(false);
    expect(existsSync(path.join(homeDir, "git-stores", "design-system-acme-ds.git"))).toBe(true);

    const initBeta = await runCliCommand(homeDir, [
      "ds",
      "init",
      "beta-ds",
      "--name",
      "Beta Design System",
      "--json",
    ]);
    expect(initBeta.exitCode).toBe(0);
    const betaPayload = JSON.parse(initBeta.stdout) as {
      ok: boolean;
      designSystem: { id: string; sandboxPath: string };
    };
    expect(betaPayload.designSystem.sandboxPath).not.toBe(acmePayload.designSystem.sandboxPath);
    expect(existsSync(path.join(betaPayload.designSystem.sandboxPath, ".git"))).toBe(false);
    expect(existsSync(path.join(homeDir, "git-stores", "design-system-beta-ds.git"))).toBe(true);

    // Duplicate id rejected cleanly
    const dupInit = await runCliCommand(homeDir, [
      "ds",
      "init",
      "acme-ds",
      "--name",
      "Duplicate",
      "--json",
    ]);
    expect(dupInit.exitCode).toBe(1);
    const dupErr = JSON.parse(dupInit.stderr) as { ok: boolean; error: { code: string } };
    expect(dupErr.ok).toBe(false);
    expect(dupErr.error.code).toBe("DESIGN_SYSTEM_EXISTS");

    // Invalid id rejected cleanly
    const badId = await runCliCommand(homeDir, ["ds", "init", "Bad_ID", "--name", "Bad", "--json"]);
    expect(badId.exitCode).toBe(1);
    const badIdErr = JSON.parse(badId.stderr) as { ok: boolean; error: { code: string } };
    expect(badIdErr.error.code).toBe("INVALID_DESIGN_SYSTEM_ID");

    const listRes = await runCliCommand(homeDir, ["ds", "list", "--json"]);
    expect(listRes.exitCode).toBe(0);
    const listPayload = JSON.parse(listRes.stdout) as {
      ok: boolean;
      designSystems: Array<{ id: string }>;
    };
    expect(listPayload.designSystems.map((d) => d.id)).toEqual(["beta-ds", "acme-ds"]);
  });

  it("validates and inspects all five DesignSystem layers and DDR ledger", async () => {
    const homeDir = await createTempHome();
    await runCliCommand(homeDir, ["ds", "init", "acme-ds", "--name", "Acme DS", "--json"]);

    const validateRes = await runCliCommand(homeDir, ["ds", "validate", "acme-ds", "--json"]);
    expect(validateRes.exitCode).toBe(0);
    const valPayload = JSON.parse(validateRes.stdout) as { ok: boolean; valid: boolean };
    expect(valPayload.ok).toBe(true);
    expect(valPayload.valid).toBe(true);

    const inspectRes = await runCliCommand(homeDir, ["ds", "inspect", "acme-ds", "--json"]);
    expect(inspectRes.exitCode).toBe(0);
    const inspectPayload = JSON.parse(inspectRes.stdout) as {
      ok: boolean;
      source: string;
      snapshot: {
        foundation: { principles: string[]; layoutFramework: { shell: string } };
        tokens: { semantic: { accent: { primary: { $value: string; $type: string } } } };
        components: Array<{
          id: string;
          sourceFile?: string;
          specimen?: { file: string; export?: string };
          props: Array<{ name: string; type: string; default?: string }>;
          usage: {
            whenToUse: string[];
            whenNotToUse: string[];
            instead: Array<{ scenario: string }>;
          };
        }>;
        patterns: unknown[];
        exemplars: unknown[];
        ddrs: unknown[];
      };
    };

    expect(inspectPayload.source).toBe("working");
    expect(inspectPayload.snapshot.foundation.layoutFramework.shell).toBe("sidebar-top-header");
    expect(inspectPayload.snapshot.tokens.semantic.accent.primary.$value).toBe(
      "{primitive.color.blue600}",
    );
    expect(inspectPayload.snapshot.tokens.semantic.accent.primary.$type).toBe("color");

    const button = inspectPayload.snapshot.components.find((c) => c.id === "button");
    expect(button).toBeDefined();
    expect(button?.specimen?.file).toBe("code/react/Button.specimen.tsx");
    expect(button?.props.find((p) => p.name === "variant")?.default).toBe('"primary"');
    expect(button?.usage.whenToUse.length).toBeGreaterThan(0);
    expect(button?.usage.instead.length).toBeGreaterThan(0);
    expect(inspectPayload.snapshot.patterns).toEqual([]);
    expect(inspectPayload.snapshot.exemplars).toEqual([]);
    expect(inspectPayload.snapshot.ddrs).toEqual([]);
  });

  it("rejects invalid DTCG aliases, invalid component defaults, and broken DDR supersededBy before releasing", async () => {
    const homeDir = await createTempHome();
    const initRes = await runCliCommand(homeDir, [
      "ds",
      "init",
      "acme-ds",
      "--name",
      "Acme DS",
      "--json",
    ]);
    const sandboxPath = (JSON.parse(initRes.stdout) as { designSystem: { sandboxPath: string } })
      .designSystem.sandboxPath;

    const initialSha = await runGit(homeDir, "acme-ds", sandboxPath, ["rev-parse", "HEAD"]);

    // 1. Broken DTCG token alias
    const tokensPath = path.join(sandboxPath, "tokens", "tokens.dtcg.json");
    const origTokens = await readFile(tokensPath, "utf8");
    await writeFile(
      tokensPath,
      JSON.stringify(
        {
          semantic: {
            broken: { $type: "color", $value: "{primitive.color.doesNotExist}" },
          },
        },
        null,
        2,
      ),
    );

    const badTokenValidate = await runCliCommand(homeDir, ["ds", "validate", "acme-ds", "--json"]);
    expect(badTokenValidate.exitCode).toBe(1);
    const badTokenJson = JSON.parse(badTokenValidate.stdout) as {
      valid: boolean;
      issues: Array<{ layer: string; message: string }>;
    };
    expect(badTokenJson.valid).toBe(false);
    expect(badTokenJson.issues.some((i) => i.layer === "tokens")).toBe(true);

    // 1b. Circular DTCG token alias
    await writeFile(
      tokensPath,
      JSON.stringify(
        {
          semantic: {
            a: { $type: "color", $value: "{semantic.b}" },
            b: { $type: "color", $value: "{semantic.a}" },
          },
        },
        null,
        2,
      ),
    );
    const circularValidate = await runCliCommand(homeDir, ["ds", "validate", "acme-ds", "--json"]);
    expect(circularValidate.exitCode).toBe(1);
    const circularJson = JSON.parse(circularValidate.stdout) as {
      issues: Array<{ layer: string; message: string }>;
    };
    expect(circularJson.issues.some((i) => i.message.includes("Circular DTCG token alias"))).toBe(
      true,
    );

    // Release must fail and create zero commits or tags
    const blockedRelease = await runCliCommand(homeDir, ["ds", "release", "acme-ds", "--json"]);
    expect(blockedRelease.exitCode).toBe(1);
    const blockedErr = JSON.parse(blockedRelease.stderr) as { error: { code: string } };
    expect(blockedErr.error.code).toBe("DESIGN_SYSTEM_VALIDATION_FAILED");
    expect(await runGit(homeDir, "acme-ds", sandboxPath, ["rev-parse", "HEAD"])).toBe(initialSha);
    expect(await runGit(homeDir, "acme-ds", sandboxPath, ["tag", "-l"])).toBe("");

    await writeFile(tokensPath, origTokens);

    // 2. Duplicate prop name validation
    const buttonPath = path.join(sandboxPath, "components", "button.component.json");
    const origButton = await readFile(buttonPath, "utf8");
    const parsedButton = JSON.parse(origButton) as {
      props: Array<{ name: string; type: string; description: string }>;
    };
    parsedButton.props.push({ name: "variant", type: "string", description: "Duplicate prop" });
    await writeFile(buttonPath, JSON.stringify(parsedButton, null, 2));

    const badCompValidate = await runCliCommand(homeDir, ["ds", "validate", "acme-ds", "--json"]);
    expect(badCompValidate.exitCode).toBe(1);
    const badCompJson = JSON.parse(badCompValidate.stdout) as {
      issues: Array<{ layer: string; path: string }>;
    };
    expect(badCompJson.issues.some((i) => i.layer === "components")).toBe(true);
    await writeFile(buttonPath, origButton);

    // 3. Superseded DDR with missing or invalid supersededBy
    const ddrPath = path.join(sandboxPath, "ddr", "index.json");
    await writeFile(
      ddrPath,
      JSON.stringify(
        {
          ddrs: [
            {
              id: "ddr-0001",
              title: "Edit form modal",
              status: "Superseded",
              rationale: "Initial choice",
              decision: "Use centered modal",
              createdAt: "2026-11-21T00:00:00.000Z",
              supersededBy: "ddr-9999",
            },
          ],
        },
        null,
        2,
      ),
    );

    const badDdrValidate = await runCliCommand(homeDir, ["ds", "validate", "acme-ds", "--json"]);
    expect(badDdrValidate.exitCode).toBe(1);
    const badDdrJson = JSON.parse(badDdrValidate.stdout) as {
      issues: Array<{ layer: string; message: string }>;
    };
    expect(badDdrJson.issues.some((i) => i.layer === "ddr")).toBe(true);
  });

  it("releases SemVer tags, inspects immutable versions, diffs snapshots, and rejects invalid/empty releases", async () => {
    const homeDir = await createTempHome();
    const initRes = await runCliCommand(homeDir, [
      "ds",
      "init",
      "acme-ds",
      "--name",
      "Acme DS",
      "--json",
    ]);
    const sandboxPath = (JSON.parse(initRes.stdout) as { designSystem: { sandboxPath: string } })
      .designSystem.sandboxPath;

    // Release initial v0.1.0
    const rel1 = await runCliCommand(homeDir, [
      "ds",
      "release",
      "acme-ds",
      "--notes",
      "Initial baseline",
      "--json",
    ]);
    expect(rel1.exitCode).toBe(0);
    const rel1Json = JSON.parse(rel1.stdout) as {
      release: { version: string; tag: string };
    };
    expect(rel1Json.release.version).toBe("0.1.0");
    expect(rel1Json.release.tag).toBe("v0.1.0");

    // Empty no-op release must be rejected
    const emptyRel = await runCliCommand(homeDir, ["ds", "release", "acme-ds", "--json"]);
    expect(emptyRel.exitCode).toBe(1);
    const emptyErr = JSON.parse(emptyRel.stderr) as { error: { code: string } };
    expect(emptyErr.error.code).toBe("NOTHING_TO_RELEASE");

    // Extend DesignSystem: semantic token + drawer component + pattern + accepted DDR
    const tokensPath = path.join(sandboxPath, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: { bg: Record<string, unknown> };
    };
    tokens.semantic.bg.elevated = { $type: "color", $value: "{primitive.color.white}" };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));

    await mkdir(path.join(sandboxPath, "components"), { recursive: true });
    await writeFile(
      path.join(sandboxPath, "components", "drawer.component.json"),
      JSON.stringify(
        {
          id: "drawer",
          name: "Drawer",
          description: "Slide-over panel for multi-field B-end editing.",
          props: [
            {
              name: "width",
              type: '"400px" | "640px" | "960px"',
              default: '"640px"',
              description: "Drawer width",
            },
          ],
          usage: {
            whenToUse: ["Editing entities with more than 5 fields."],
            whenNotToUse: ["Simple destructive confirmation."],
            instead: [{ scenario: "Destructive confirm", use: "Modal confirm dialog" }],
          },
        },
        null,
        2,
      ),
    );

    await writeFile(
      path.join(sandboxPath, "patterns", "index.json"),
      JSON.stringify(
        {
          patterns: [
            {
              id: "entity-edit-drawer",
              name: "Entity Edit Drawer",
              description: "Standard slide-over edit pattern with sticky footer actions.",
              slots: [
                { name: "header", required: true, description: "Title and close trigger" },
                { name: "form", required: true, description: "Structured form body" },
                {
                  name: "footer",
                  required: true,
                  description: "Cancel left, primary submit right",
                },
              ],
              triggers: ["Edit button on table row"],
              components: ["drawer", "button"],
            },
          ],
        },
        null,
        2,
      ),
    );

    await writeFile(
      path.join(sandboxPath, "ddr", "index.json"),
      JSON.stringify(
        {
          ddrs: [
            {
              id: "ddr-0001",
              title: "Use 640px Drawer for >5 field forms",
              status: "Accepted",
              rationale: "Preserves list context behind slide-over panel.",
              decision: "All entity edit forms with >5 fields use ProductDrawer width=640px.",
              createdAt: "2026-11-21T10:00:00.000Z",
            },
          ],
        },
        null,
        2,
      ),
    );

    // Release v0.2.0 via --bump minor
    const rel2 = await runCliCommand(homeDir, [
      "ds",
      "release",
      "acme-ds",
      "--bump",
      "minor",
      "--notes",
      "Add Drawer & entity edit pattern",
      "--json",
    ]);
    expect(rel2.exitCode).toBe(0);
    const rel2Json = JSON.parse(rel2.stdout) as {
      release: { version: string; tag: string };
    };
    expect(rel2Json.release.version).toBe("0.2.0");

    // Make an uncommitted working-tree change, then inspect 0.1.0 without touching working tree
    const workingTokenDraft = JSON.stringify({
      ...tokens,
      semantic: {
        ...tokens.semantic,
        bg: {
          ...tokens.semantic.bg,
          draftOnly: { $type: "color", $value: "{primitive.color.slate50}" },
        },
      },
    });
    await writeFile(tokensPath, workingTokenDraft);

    const inspectV1 = await runCliCommand(homeDir, [
      "ds",
      "inspect",
      "acme-ds",
      "--version",
      "0.1.0",
      "--json",
    ]);
    expect(inspectV1.exitCode).toBe(0);
    const v1Json = JSON.parse(inspectV1.stdout) as {
      source: string;
      version: string;
      snapshot: { components: Array<{ id: string }>; patterns: unknown[]; ddrs: unknown[] };
    };
    expect(v1Json.source).toBe("tag");
    expect(v1Json.version).toBe("0.1.0");
    expect(v1Json.snapshot.components.map((c) => c.id)).toEqual(["button"]);
    expect(v1Json.snapshot.patterns).toEqual([]);
    expect(v1Json.snapshot.ddrs).toEqual([]);
    // Working tree must remain untouched
    expect(await readFile(tokensPath, "utf8")).toBe(workingTokenDraft);

    // Reject downgrade and duplicate versions
    const downgradeRes = await runCliCommand(homeDir, [
      "ds",
      "release",
      "acme-ds",
      "--version",
      "0.1.5",
      "--json",
    ]);
    expect(downgradeRes.exitCode).toBe(1);
    expect((JSON.parse(downgradeRes.stderr) as { error: { code: string } }).error.code).toBe(
      "INVALID_VERSION",
    );

    const dupVerRes = await runCliCommand(homeDir, [
      "ds",
      "release",
      "acme-ds",
      "--version",
      "0.2.0",
      "--json",
    ]);
    expect(dupVerRes.exitCode).toBe(1);
    expect((JSON.parse(dupVerRes.stderr) as { error: { code: string } }).error.code).toBe(
      "INVALID_VERSION",
    );

    // Check versions list
    const versionsRes = await runCliCommand(homeDir, ["ds", "versions", "acme-ds", "--json"]);
    expect(versionsRes.exitCode).toBe(0);
    const versionsJson = JSON.parse(versionsRes.stdout) as {
      versions: Array<{ version: string; tag: string }>;
    };
    expect(versionsJson.versions.map((v) => v.version)).toEqual(["0.1.0", "0.2.0"]);

    // Diff 0.1.0 -> 0.2.0
    const diffRes = await runCliCommand(homeDir, [
      "ds",
      "diff",
      "acme-ds",
      "0.1.0",
      "0.2.0",
      "--json",
    ]);
    expect(diffRes.exitCode).toBe(0);
    const diffJson = JSON.parse(diffRes.stdout) as {
      diff: {
        fromVersion: string;
        toVersion: string;
        tokens: { added: string[] };
        components: { added: string[] };
        patterns: { added: string[] };
        ddrs: { added: string[] };
      };
    };
    expect(diffJson.diff.fromVersion).toBe("0.1.0");
    expect(diffJson.diff.toVersion).toBe("0.2.0");
    expect(diffJson.diff.tokens.added).toContain("semantic.bg.elevated");
    expect(diffJson.diff.components.added).toEqual(["drawer"]);
    expect(diffJson.diff.patterns.added).toEqual(["entity-edit-drawer"]);
    expect(diffJson.diff.ddrs.added).toEqual(["ddr-0001"]);

    // Explicit --version release using the uncommitted workingTokenDraft edit
    const rel3 = await runCliCommand(homeDir, [
      "ds",
      "release",
      "acme-ds",
      "--version",
      "0.3.0",
      "--notes",
      "Explicit version release",
      "--json",
    ]);
    expect(rel3.exitCode).toBe(0);
    const rel3Json = JSON.parse(rel3.stdout) as { release: { version: string; tag: string } };
    expect(rel3Json.release.version).toBe("0.3.0");
    expect(rel3Json.release.tag).toBe("v0.3.0");
  });

  it("exposes zero raw Git subcommands in CLI help", async () => {
    const homeDir = await createTempHome();
    const rootHelp = await runCliCommand(homeDir, ["--help"]);
    const dsHelp = await runCliCommand(homeDir, ["ds", "--help"]);
    expect(rootHelp.exitCode).toBe(0);
    expect(dsHelp.exitCode).toBe(0);

    const combined = `${rootHelp.stdout}\n${dsHelp.stdout}`;
    for (const forbidden of ["tag", "branch", "worktree", "checkout", "merge", "rebase"]) {
      expect(combined).not.toMatch(new RegExp(`^\\s+${forbidden}\\b`, "m"));
    }
  });
});
