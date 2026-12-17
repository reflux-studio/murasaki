import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { DesignSystemService, ProjectService } from "../src/index.js";

const execFileAsync = promisify(execFile);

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
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-core-tx-"));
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

describe("Seam 1: DesignSystemService atomic transaction rollback (real fs + real git)", () => {
  it("rolls back HEAD, manifest, and tag when release fails after commit and before tag", async () => {
    const homeDir = await createTempHome();
    const setupService = new DesignSystemService({ homeDir });
    const summary = await setupService.init({
      id: "tx-ds",
      name: "Transactional DS",
    });

    // Verify physical .git isolation (D2): zero .git inside workspace
    expect(existsSync(path.join(summary.sandboxPath, ".git"))).toBe(false);

    const manifestPath = path.join(summary.sandboxPath, "ds.json");
    const preReleaseSha = await runGit(homeDir, "tx-ds", summary.sandboxPath, [
      "rev-parse",
      "HEAD",
    ]);
    const originalManifest = await readFile(manifestPath, "utf8");

    const failingService = new DesignSystemService({
      homeDir,
      faultInjection: {
        afterCommitBeforeTag: () => {
          throw new Error("Simulated crash before creating release tag");
        },
      },
    });

    await expect(failingService.release("tx-ds", { notes: "Should roll back" })).rejects.toThrow(
      "Simulated crash before creating release tag",
    );

    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["rev-parse", "HEAD"])).toBe(
      preReleaseSha,
    );
    expect(await readFile(manifestPath, "utf8")).toBe(originalManifest);
    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["tag", "-l"])).toBe("");
    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["status", "--porcelain"])).toBe("");

    // Subsequent clean release succeeds
    const rel = await setupService.release("tx-ds", { notes: "Clean retry" });
    expect(rel.version).toBe("0.1.0");
    expect(rel.tag).toBe("v0.1.0");
    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["tag", "-l"])).toBe("v0.1.0");

    // Also verify rollback preserves pending working-tree edits on a subsequent release failure
    const tokensPath = path.join(summary.sandboxPath, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: { bg: Record<string, unknown> };
    };
    tokens.semantic.bg.subtle = { $type: "color", $value: "{primitive.color.slate50}" };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));

    const v1Sha = await runGit(homeDir, "tx-ds", summary.sandboxPath, ["rev-parse", "HEAD"]);
    const v1Manifest = await readFile(manifestPath, "utf8");

    await expect(failingService.release("tx-ds", { bump: "minor" })).rejects.toThrow(
      "Simulated crash before creating release tag",
    );

    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["rev-parse", "HEAD"])).toBe(v1Sha);
    expect(await readFile(manifestPath, "utf8")).toBe(v1Manifest);
    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["tag", "-l"])).toBe("v0.1.0");

    const rel2 = await setupService.release("tx-ds", { bump: "minor" });
    expect(rel2.version).toBe("0.2.0");
    expect(await runGit(homeDir, "tx-ds", summary.sandboxPath, ["tag", "-l"])).toBe(
      "v0.1.0\nv0.2.0",
    );
  });

  it("cleans up partial sandbox directory and registry entry when init fails mid-way", async () => {
    const homeDir = await createTempHome();
    const failingInit = new DesignSystemService({
      homeDir,
      faultInjection: {
        afterRepoInitBeforeRegister: () => {
          throw new Error("Simulated failure before registry write");
        },
      },
    });

    await expect(
      failingInit.init({
        id: "broken-init",
        name: "Broken Init",
      }),
    ).rejects.toThrow("Simulated failure before registry write");

    expect(existsSync(path.join(homeDir, "design-systems", "broken-init"))).toBe(false);
    const cleanService = new DesignSystemService({ homeDir });
    expect(await cleanService.list()).toEqual([]);

    // Re-initializing with the same id succeeds cleanly
    const created = await cleanService.init({
      id: "broken-init",
      name: "Recovered Init",
    });
    expect(created.id).toBe("broken-init");
  });

  it("extracts DS previewColors/versions/componentCount and duplicates DS & Project cleanly", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projService = new ProjectService({ homeDir, designSystemService: dsService });

    await dsService.init({ id: "aurora-ds", name: "Aurora UI" });
    await dsService.release("aurora-ds", { version: "0.1.0", notes: "v0.1.0" });
    const tokensPath = path.join(
      homeDir,
      "design-systems",
      "aurora-ds",
      "tokens",
      "tokens.dtcg.json",
    );
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: { bg: Record<string, unknown> };
    };
    tokens.semantic.bg.elevated = { $type: "color", $value: "{primitive.color.white}" };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));
    await dsService.release("aurora-ds", { version: "0.2.0", notes: "v0.2.0" });

    const dsList = await dsService.list();
    expect(dsList).toHaveLength(1);
    expect(dsList[0]?.versions).toEqual(["0.2.0", "0.1.0"]);
    expect(dsList[0]?.previewColors?.length).toBeGreaterThan(0);
    expect(dsList[0]?.componentCount).toBeGreaterThan(0);
    expect(dsList[0]?.tokenCount).toBeGreaterThan(0);

    const dsCopy = await dsService.duplicate("aurora-ds");
    expect(dsCopy.id).toBe("aurora-ds-copy");
    expect(dsCopy.name).toBe("Aurora UI Copy");
    expect(dsCopy.currentVersion).toBeNull();
    expect(dsCopy.versions).toEqual([]);

    await projService.init({
      id: "crm-app",
      name: "CRM App",
      designSystemId: "aurora-ds",
      designSystemVersion: "0.1.0",
    });
    const projCopy = await projService.duplicate("crm-app");
    expect(projCopy.id).toBe("crm-app-copy");
    expect(projCopy.name).toBe("CRM App Copy");
    expect(projCopy.designSystems[0]?.id).toBe("aurora-ds");
    expect(projCopy.designSystems[0]?.version).toBe("0.1.0");
    expect(
      existsSync(path.join(homeDir, "runtime", "workspace-ds", "crm-app-copy", "aurora-ds@0.1.0")),
    ).toBe(true);
  });
});
