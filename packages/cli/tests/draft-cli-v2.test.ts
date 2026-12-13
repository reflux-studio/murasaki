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

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-draft-cli-v2-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("ADR-0007 CLI: Standalone Projects & Single-Asset Drafts", () => {
  it("supports project init without --ds and full draft open/list/switch/finalize --continue/discard flows", async () => {
    const homeDir = await createTempHome();

    // 1. Standalone Project without --ds
    const initRes = await runCliCommand(homeDir, [
      "project",
      "init",
      "deck-app",
      "--name",
      "Deck App",
      "--json",
    ]);
    expect(initRes.exitCode).toBe(0);
    const projJson = JSON.parse(initRes.stdout) as {
      project: { id: string; sandboxPath: string; designSystems: unknown[] };
    };
    expect(projJson.project.designSystems).toEqual([]);

    // 2. Open Draft for Project, edit, switch, finalize -> 1 Commit + 1 Tag
    const openRes = await runCliCommand(homeDir, [
      "draft",
      "open",
      "--project",
      "deck-app",
      "--id",
      "hero-polish",
      "--title",
      "Hero Polish",
      "--json",
    ]);
    expect(openRes.exitCode).toBe(0);
    const openJson = JSON.parse(openRes.stdout) as {
      draft: { id: string; worktreePath: string };
    };
    expect(openJson.draft.id).toBe("hero-polish");

    const listRes = await runCliCommand(homeDir, [
      "draft",
      "list",
      "--project",
      "deck-app",
      "--json",
    ]);
    expect(listRes.exitCode).toBe(0);
    expect(
      (JSON.parse(listRes.stdout) as { drafts: Array<{ id: string }> }).drafts.map((d) => d.id),
    ).toEqual(["hero-polish"]);

    await mkdir(path.join(openJson.draft.worktreePath, "src", "pages"), { recursive: true });
    await writeFile(
      path.join(openJson.draft.worktreePath, "src", "pages", "DeckPage.tsx"),
      "export function DeckPage() { return <div>Deck</div>; }\n",
      "utf8",
    );

    const finalizeRes = await runCliCommand(homeDir, [
      "draft",
      "finalize",
      "--project",
      "deck-app",
      "--draft",
      "hero-polish",
      "--summary",
      "Polish deck hero",
      "--json",
    ]);
    expect(finalizeRes.exitCode).toBe(0);
    const finJson = JSON.parse(finalizeRes.stdout) as {
      status: string;
      versionTag: string;
    };
    expect(finJson.status).toBe("finalized");
    expect(finJson.versionTag).toBe("v0.1.0");
    expect(existsSync(path.join(projJson.project.sandboxPath, "src/pages/DeckPage.tsx"))).toBe(
      true,
    );

    // 3. Conflict & --continue recovery on Project Draft
    const openConflict = await runCliCommand(homeDir, [
      "draft",
      "open",
      "--project",
      "deck-app",
      "--id",
      "sync-test",
      "--title",
      "Sync Test",
      "--json",
    ]);
    expect(openConflict.exitCode).toBe(0);
    const conflictWt = (JSON.parse(openConflict.stdout) as { draft: { worktreePath: string } })
      .draft.worktreePath;

    await writeFile(path.join(projJson.project.sandboxPath, "README.md"), "# Main\n", "utf8");
    await runGit(projJson.project.sandboxPath, ["add", "-A"]);
    await runGit(projJson.project.sandboxPath, ["commit", "-m", "main readme"]);

    await writeFile(path.join(conflictWt, "README.md"), "# Draft\n", "utf8");
    const firstTry = await runCliCommand(homeDir, [
      "draft",
      "finalize",
      "--project",
      "deck-app",
      "--draft",
      "sync-test",
      "--json",
    ]);
    expect(firstTry.exitCode).toBe(1);
    const conflictPayload = JSON.parse(firstTry.stdout) as {
      status: string;
      conflictedFiles: string[];
    };
    expect(conflictPayload.status).toBe("conflict");
    expect(conflictPayload.conflictedFiles).toContain("README.md");

    await writeFile(path.join(conflictWt, "README.md"), "# Resolved\n", "utf8");
    await runGit(conflictWt, ["add", "README.md"]);
    const secondTry = await runCliCommand(homeDir, [
      "draft",
      "finalize",
      "--project",
      "deck-app",
      "--draft",
      "sync-test",
      "--continue",
      "--json",
    ]);
    expect(secondTry.exitCode).toBe(0);
    const secondPayload = JSON.parse(secondTry.stdout) as { status: string; versionTag: string };
    expect(secondPayload.status).toBe("finalized");
    expect(secondPayload.versionTag).toBe("v0.1.1");
    expect(await readFile(path.join(projJson.project.sandboxPath, "README.md"), "utf8")).toBe(
      "# Resolved\n",
    );

    // 4. DesignSystem Draft open -> discard
    const initDs = await runCliCommand(homeDir, [
      "ds",
      "init",
      "clean-ds",
      "--name",
      "Clean DS",
      "--json",
    ]);
    expect(initDs.exitCode).toBe(0);
    const openDsDraft = await runCliCommand(homeDir, [
      "draft",
      "open",
      "--ds",
      "clean-ds",
      "--id",
      "ds-exp",
      "--title",
      "DS Experiment",
      "--json",
    ]);
    expect(openDsDraft.exitCode).toBe(0);

    const discardDs = await runCliCommand(homeDir, [
      "draft",
      "discard",
      "--ds",
      "clean-ds",
      "--draft",
      "ds-exp",
      "--json",
    ]);
    expect(discardDs.exitCode).toBe(0);
    expect((JSON.parse(discardDs.stdout) as { draft: { status: string } }).draft.status).toBe(
      "discarded",
    );
  });
});
