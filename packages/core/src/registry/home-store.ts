import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";

export const RegisteredDesignSystemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sandboxPath: z.string().min(1),
  createdAt: z.string().min(1),
  trashedAt: z.string().min(1).optional(),
});

export type RegisteredDesignSystem = z.infer<typeof RegisteredDesignSystemSchema>;

export const RegisteredProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sandboxPath: z.string().min(1),
  designSystemId: z.string().min(1),
  designSystemVersion: z.string().min(1),
  createdAt: z.string().min(1),
  trashedAt: z.string().min(1).optional(),
});

export type RegisteredProject = z.infer<typeof RegisteredProjectSchema>;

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
 * Directory-as-SSOT workspace store under `<homeDir>` (D2/D5 prefix-free Monorepo layout).
 *
 * Active workspaces live in:
 * - `<homeDir>/workspaces/<id>/workspace.json`
 * - `<homeDir>/design-systems/<id>/ds.json`
 *
 * Trashed workspaces live in:
 * - `<homeDir>/.trash/workspaces/<id>/workspace.json`
 * - `<homeDir>/.trash/design-systems/<id>/ds.json`
 */
export class HomeStore {
  readonly homeDir: string;

  constructor(explicitHomeDir?: string) {
    this.homeDir = resolveMurasakiHome(explicitHomeDir);
  }

  getDesignSystemsRootDir(): string {
    return path.join(this.homeDir, "design-systems");
  }

  getTrashedDesignSystemsRootDir(): string {
    return path.join(this.homeDir, ".trash", "design-systems");
  }

  getDesignSystemWorkspaceDir(id: string): string {
    return path.join(this.getDesignSystemsRootDir(), id);
  }

  getTrashedDesignSystemWorkspaceDir(id: string): string {
    return path.join(this.getTrashedDesignSystemsRootDir(), id);
  }

  getDesignSystemSandboxDir(id: string): string {
    return this.getDesignSystemWorkspaceDir(id);
  }

  getDesignSystemStoreRootDir(): string {
    return path.join(this.homeDir, "store", "ds");
  }

  getDesignSystemStoreDir(id: string, version: string): string {
    return path.join(this.getDesignSystemStoreRootDir(), `${id}@${version}`);
  }

  /**
   * External git stores live outside workspace working trees (`~/.murasaki/git-stores/`)
   * so Agents operating inside workspace folders physically cannot touch `.git`.
   */
  getGitStoresRootDir(): string {
    return path.join(this.homeDir, "git-stores");
  }

  getGitStoreDir(assetKind: "project" | "design-system" | "workspace", id: string): string {
    return path.join(this.getGitStoresRootDir(), `${assetKind}-${id}.git`);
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

  getProjectsRootDir(): string {
    return path.join(this.homeDir, "workspaces");
  }

  getTrashedProjectsRootDir(): string {
    return path.join(this.homeDir, ".trash", "workspaces");
  }

  getProjectWorkspaceDir(id: string): string {
    return path.join(this.getProjectsRootDir(), id);
  }

  getTrashedProjectWorkspaceDir(id: string): string {
    return path.join(this.getTrashedProjectsRootDir(), id);
  }

  getProjectSandboxDir(id: string): string {
    return this.getProjectWorkspaceDir(id);
  }

  getProjectDesignSystemsDir(projectId: string): string {
    return path.join(this.homeDir, "runtime", "workspace-ds", projectId);
  }

  getProjectPreviewPath(projectId: string): string {
    return path.join(this.homeDir, "runtime", "previews", `${projectId}.jpg`);
  }

  getGlobalSkillsDir(): string {
    return path.join(this.homeDir, "runtime", "skills");
  }

  getRuntimeServersPath(): string {
    return path.join(this.homeDir, "runtime", "servers.json");
  }

  getProjectCapturesDir(projectId: string): string {
    return path.join(this.homeDir, "runtime", "captures", projectId);
  }

  getHandoffsDir(): string {
    return path.join(this.homeDir, "state", "handoffs");
  }

  getStateDbPath(): string {
    return path.join(this.homeDir, "state", "murasaki.db");
  }

  private async readTrashedAt(workspaceDir: string): Promise<string> {
    const metaPath = path.join(workspaceDir, ".trashed.json");
    if (existsSync(metaPath)) {
      const parsed = TrashedMetaSchema.safeParse(await readJsonFile(metaPath));
      if (parsed.success) return parsed.data.trashedAt;
    }
    return new Date().toISOString();
  }

  private async readDesignSystemEntryFromDir(
    id: string,
    workspaceDir: string,
    trashed: boolean,
  ): Promise<RegisteredDesignSystem | undefined> {
    const sandboxPath = workspaceDir;
    const manifestPath = path.join(sandboxPath, "ds.json");
    if (!existsSync(manifestPath)) return undefined;
    const raw = (await readJsonFile(manifestPath)) as {
      id?: string;
      name?: string;
      createdAt?: string;
    };
    const trashedAt = trashed ? await this.readTrashedAt(workspaceDir) : undefined;
    return {
      id: raw.id ?? id,
      name: raw.name ?? id,
      sandboxPath,
      createdAt: raw.createdAt ?? new Date(0).toISOString(),
      ...(trashedAt ? { trashedAt } : {}),
    };
  }

  private async readProjectEntryFromDir(
    id: string,
    workspaceDir: string,
    trashed: boolean,
  ): Promise<RegisteredProject | undefined> {
    const sandboxPath = workspaceDir;
    const manifestPath = path.join(sandboxPath, "workspace.json");
    if (!existsSync(manifestPath)) return undefined;
    const raw = (await readJsonFile(manifestPath)) as {
      id?: string;
      name?: string;
      createdAt?: string;
      designSystem?: { id?: string; version?: string };
      designSystems?: Array<{ id?: string; version?: string }>;
    };
    const primary = raw.designSystems?.[0] ?? raw.designSystem;
    const trashedAt = trashed ? await this.readTrashedAt(workspaceDir) : undefined;
    return {
      id: raw.id ?? id,
      name: raw.name ?? id,
      sandboxPath,
      designSystemId: primary?.id ?? "none",
      designSystemVersion: primary?.version ?? "0.0.0",
      createdAt: raw.createdAt ?? new Date(0).toISOString(),
      ...(trashedAt ? { trashedAt } : {}),
    };
  }

  async getDesignSystemEntry(id: string): Promise<RegisteredDesignSystem | undefined> {
    const active = await this.readDesignSystemEntryFromDir(
      id,
      this.getDesignSystemWorkspaceDir(id),
      false,
    );
    if (active) return active;
    return this.readDesignSystemEntryFromDir(id, this.getTrashedDesignSystemWorkspaceDir(id), true);
  }

  async listDesignSystemEntries(
    options: { trashed?: TrashFilter } = {},
  ): Promise<RegisteredDesignSystem[]> {
    const filter = options.trashed ?? "active";
    const results: RegisteredDesignSystem[] = [];

    if (filter === "active" || filter === "all") {
      const root = this.getDesignSystemsRootDir();
      if (existsSync(root)) {
        const dirs = await readdir(root, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readDesignSystemEntryFromDir(
            d.name,
            path.join(root, d.name),
            false,
          );
          if (entry) results.push(entry);
        }
      }
    }

    if (filter === "trashed" || filter === "all") {
      const trashRoot = this.getTrashedDesignSystemsRootDir();
      if (existsSync(trashRoot)) {
        const dirs = await readdir(trashRoot, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readDesignSystemEntryFromDir(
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

  async moveDesignSystemToTrash(id: string): Promise<RegisteredDesignSystem | undefined> {
    const activeDir = this.getDesignSystemWorkspaceDir(id);
    const trashDir = this.getTrashedDesignSystemWorkspaceDir(id);
    if (!existsSync(activeDir)) {
      return this.readDesignSystemEntryFromDir(id, trashDir, true);
    }
    await mkdir(this.getTrashedDesignSystemsRootDir(), { recursive: true });
    if (existsSync(trashDir)) {
      await rm(trashDir, { recursive: true, force: true });
    }
    await rename(activeDir, trashDir);
    const trashedAt = new Date().toISOString();
    await writeJsonAtomic(path.join(trashDir, ".trashed.json"), { trashedAt });
    return this.readDesignSystemEntryFromDir(id, trashDir, true);
  }

  async restoreDesignSystemFromTrash(id: string): Promise<RegisteredDesignSystem | undefined> {
    const activeDir = this.getDesignSystemWorkspaceDir(id);
    const trashDir = this.getTrashedDesignSystemWorkspaceDir(id);
    if (!existsSync(trashDir)) {
      return this.readDesignSystemEntryFromDir(id, activeDir, false);
    }
    await mkdir(this.getDesignSystemsRootDir(), { recursive: true });
    await rename(trashDir, activeDir);
    await rm(path.join(activeDir, ".trashed.json"), { force: true });
    return this.readDesignSystemEntryFromDir(id, activeDir, false);
  }

  async getProjectEntry(id: string): Promise<RegisteredProject | undefined> {
    const active = await this.readProjectEntryFromDir(id, this.getProjectWorkspaceDir(id), false);
    if (active) return active;
    return this.readProjectEntryFromDir(id, this.getTrashedProjectWorkspaceDir(id), true);
  }

  async listProjectEntries(options: { trashed?: TrashFilter } = {}): Promise<RegisteredProject[]> {
    const filter = options.trashed ?? "active";
    const results: RegisteredProject[] = [];

    if (filter === "active" || filter === "all") {
      const root = this.getProjectsRootDir();
      if (existsSync(root)) {
        const dirs = await readdir(root, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readProjectEntryFromDir(d.name, path.join(root, d.name), false);
          if (entry) results.push(entry);
        }
      }
    }

    if (filter === "trashed" || filter === "all") {
      const trashRoot = this.getTrashedProjectsRootDir();
      if (existsSync(trashRoot)) {
        const dirs = await readdir(trashRoot, { withFileTypes: true });
        for (const d of dirs) {
          if (!d.isDirectory() || d.name.startsWith(".")) continue;
          const entry = await this.readProjectEntryFromDir(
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

  async moveProjectToTrash(id: string): Promise<RegisteredProject | undefined> {
    const activeDir = this.getProjectWorkspaceDir(id);
    const trashDir = this.getTrashedProjectWorkspaceDir(id);
    if (!existsSync(activeDir)) {
      return this.readProjectEntryFromDir(id, trashDir, true);
    }
    await mkdir(this.getTrashedProjectsRootDir(), { recursive: true });
    if (existsSync(trashDir)) {
      await rm(trashDir, { recursive: true, force: true });
    }
    await rename(activeDir, trashDir);
    const trashedAt = new Date().toISOString();
    await writeJsonAtomic(path.join(trashDir, ".trashed.json"), { trashedAt });
    return this.readProjectEntryFromDir(id, trashDir, true);
  }

  async restoreProjectFromTrash(id: string): Promise<RegisteredProject | undefined> {
    const activeDir = this.getProjectWorkspaceDir(id);
    const trashDir = this.getTrashedProjectWorkspaceDir(id);
    if (!existsSync(trashDir)) {
      return this.readProjectEntryFromDir(id, activeDir, false);
    }
    await mkdir(this.getProjectsRootDir(), { recursive: true });
    await rename(trashDir, activeDir);
    await rm(path.join(activeDir, ".trashed.json"), { force: true });
    return this.readProjectEntryFromDir(id, activeDir, false);
  }
}
