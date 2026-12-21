import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";

export const RegisteredWorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sandboxPath: z.string().min(1),
  createdAt: z.string().min(1),
  trashedAt: z.string().min(1).optional(),
  parseError: z.string().optional(),
});

export type RegisteredWorkspace = z.infer<typeof RegisteredWorkspaceSchema>;

export type TrashFilter = "active" | "trashed" | "all";

const TrashedMetaSchema = z.object({
  trashedAt: z.string().min(1),
});

/**
 * Resolve the Murasaki home directory from explicit option, MURASAKI_HOME env var, or ~/.murasaki.
 */
export function resolveMurasakiHome(explicitHomeDir?: string): string {
  const configured = explicitHomeDir ?? process.env.MURASAKI_HOME;
  if (configured && configured.trim().length > 0) {
    return path.resolve(configured);
  }
  return path.join(os.homedir(), ".murasaki");
}

/**
 * Directory-as-SSOT workspace store under `<homeDir>`.
 *
 * - Active workspaces: `<homeDir>/workspaces/<id>/workspace.json`
 * - Trashed workspaces: `<homeDir>/.trash/workspaces/<id>/workspace.json`
 * - External git: `<homeDir>/git-stores/<id>.git`
 * - Global immutable DS registry: `<homeDir>/registry/design-systems/<id>/<semver>/`
 */
export class HomeStore {
  readonly homeDir: string;

  constructor(explicitHomeDir?: string) {
    this.homeDir = resolveMurasakiHome(explicitHomeDir);
  }

  getWorkspacesRootDir(): string {
    return path.join(this.homeDir, "workspaces");
  }

  getTrashedWorkspacesRootDir(): string {
    return path.join(this.homeDir, ".trash", "workspaces");
  }

  getWorkspaceDir(id: string): string {
    return path.join(this.getWorkspacesRootDir(), id);
  }

  getTrashedWorkspaceDir(id: string): string {
    return path.join(this.getTrashedWorkspacesRootDir(), id);
  }

  getWorkspaceSandboxDir(id: string): string {
    return this.getWorkspaceDir(id);
  }

  /**
   * External git stores live outside workspace working trees (`~/.murasaki/git-stores/<id>.git`)
   * so Agents operating inside workspace folders physically cannot touch `.git`.
   */
  getGitStoresRootDir(): string {
    return path.join(this.homeDir, "git-stores");
  }

  getGitStoreDir(id: string): string {
    return path.join(this.getGitStoresRootDir(), `${id}.git`);
  }

  /**
   * Global immutable SemVer Design System Registry (`~/.murasaki/registry/design-systems/<id>/<semver>/`).
   */
  getRegistryDesignSystemsRootDir(): string {
    return path.join(this.homeDir, "registry", "design-systems");
  }

  getRegistryDesignSystemDir(id: string): string {
    return path.join(this.getRegistryDesignSystemsRootDir(), id);
  }

  getRegistryDesignSystemVersionDir(id: string, version: string): string {
    return path.join(this.getRegistryDesignSystemDir(id), version);
  }

  getWorkspacePreviewPath(workspaceId: string): string {
    return path.join(this.homeDir, "runtime", "previews", `${workspaceId}.jpg`);
  }

  getGlobalSkillsDir(): string {
    return path.join(this.homeDir, "runtime", "skills");
  }

  getRuntimeServersPath(): string {
    return path.join(this.homeDir, "runtime", "servers.json");
  }

  getWorkspaceCapturesDir(workspaceId: string): string {
    return path.join(this.homeDir, "runtime", "captures", workspaceId);
  }

  getHandoffsDir(): string {
    return path.join(this.homeDir, "state", "handoffs");
  }

  getStateDbPath(): string {
    return path.join(this.homeDir, "state", "murasaki.db");
  }

  private async readTrashedAt(
    workspaceDir: string,
  ): Promise<{ trashedAt: string; parseError?: string }> {
    const metaPath = path.join(workspaceDir, ".trashed.json");
    if (!existsSync(metaPath)) {
      return { trashedAt: new Date().toISOString() };
    }
    try {
      const parsed = TrashedMetaSchema.safeParse(await readJsonFile(metaPath));
      if (parsed.success) return { trashedAt: parsed.data.trashedAt };
      return {
        trashedAt: new Date().toISOString(),
        parseError: `Invalid .trashed.json at "${metaPath}": expected { trashedAt: string }.`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        trashedAt: new Date().toISOString(),
        parseError: `Failed to parse .trashed.json at "${metaPath}": ${message}`,
      };
    }
  }

  private async readWorkspaceEntryFromDir(
    id: string,
    workspaceDir: string,
    trashed: boolean,
  ): Promise<RegisteredWorkspace | undefined> {
    const sandboxPath = workspaceDir;
    const manifestPath = path.join(sandboxPath, "workspace.json");
    if (!existsSync(manifestPath)) return undefined;
    let raw: { id?: string; name?: string; createdAt?: string } = {};
    let parseError: string | undefined;
    try {
      const parsed = (await readJsonFile(manifestPath)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        raw = parsed as { id?: string; name?: string; createdAt?: string };
      } else {
        parseError = `Invalid workspace.json at "${manifestPath}": expected a JSON object.`;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      parseError = `Failed to parse workspace.json at "${manifestPath}": ${message}`;
    }
    const trashedMeta = trashed ? await this.readTrashedAt(workspaceDir) : undefined;
    const trashedAt = trashedMeta?.trashedAt;
    if (!parseError && trashedMeta?.parseError) {
      parseError = trashedMeta.parseError;
    }
    return {
      id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : id,
      name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id,
      sandboxPath,
      createdAt:
        typeof raw.createdAt === "string" && raw.createdAt.length > 0
          ? raw.createdAt
          : new Date(0).toISOString(),
      ...(parseError ? { parseError } : {}),
      ...(trashedAt ? { trashedAt } : {}),
    };
  }

  async getWorkspaceEntry(id: string): Promise<RegisteredWorkspace | undefined> {
    const active = await this.readWorkspaceEntryFromDir(id, this.getWorkspaceDir(id), false);
    if (active) return active;
    return this.readWorkspaceEntryFromDir(id, this.getTrashedWorkspaceDir(id), true);
  }

  async listWorkspaceEntries(
    options: { trashed?: TrashFilter } = {},
  ): Promise<RegisteredWorkspace[]> {
    const filter = options.trashed ?? "active";
    const results: RegisteredWorkspace[] = [];

    if (filter === "active" || filter === "all") {
      const root = this.getWorkspacesRootDir();
      if (existsSync(root)) {
        const dirs = await readdir(root, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readWorkspaceEntryFromDir(
            d.name,
            path.join(root, d.name),
            false,
          );
          if (entry) results.push(entry);
        }
      }
    }

    if (filter === "trashed" || filter === "all") {
      const trashRoot = this.getTrashedWorkspacesRootDir();
      if (existsSync(trashRoot)) {
        const dirs = await readdir(trashRoot, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readWorkspaceEntryFromDir(
            d.name,
            path.join(trashRoot, d.name),
            true,
          );
          if (entry) results.push(entry);
        }
      }
    }

    return results.sort((a, b) => a.id.localeCompare(b.id));
  }

  async moveWorkspaceToTrash(id: string): Promise<RegisteredWorkspace | undefined> {
    const activeDir = this.getWorkspaceDir(id);
    const trashDir = this.getTrashedWorkspaceDir(id);
    if (!existsSync(activeDir)) {
      return this.readWorkspaceEntryFromDir(id, trashDir, true);
    }
    await mkdir(this.getTrashedWorkspacesRootDir(), { recursive: true });
    if (existsSync(trashDir)) {
      await rm(trashDir, { recursive: true, force: true });
    }
    await rename(activeDir, trashDir);
    const trashedAt = new Date().toISOString();
    await writeJsonAtomic(path.join(trashDir, ".trashed.json"), { trashedAt });
    return this.readWorkspaceEntryFromDir(id, trashDir, true);
  }

  async restoreWorkspaceFromTrash(id: string): Promise<RegisteredWorkspace | undefined> {
    const activeDir = this.getWorkspaceDir(id);
    const trashDir = this.getTrashedWorkspaceDir(id);
    if (!existsSync(trashDir)) {
      return this.readWorkspaceEntryFromDir(id, activeDir, false);
    }
    await mkdir(this.getWorkspacesRootDir(), { recursive: true });
    await rename(trashDir, activeDir);
    await rm(path.join(activeDir, ".trashed.json"), { force: true });
    return this.readWorkspaceEntryFromDir(id, activeDir, false);
  }
}
