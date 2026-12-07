import { existsSync } from "node:fs";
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

function matchesTrashFilter(trashedAt: string | undefined, filter: TrashFilter): boolean {
  if (filter === "all") return true;
  if (filter === "trashed") return Boolean(trashedAt);
  return !trashedAt;
}

export const RegistrySchema = z.object({
  schemaVersion: z.literal("1"),
  designSystems: z.record(z.string(), RegisteredDesignSystemSchema),
  projects: z.record(z.string(), RegisteredProjectSchema).default({}),
});

export type RegistryData = z.infer<typeof RegistrySchema>;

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

function emptyRegistry(): RegistryData {
  return {
    schemaVersion: "1",
    designSystems: {},
    projects: {},
  };
}

/**
 * Persistent store managing the local Murasaki registry under <homeDir>/registry.json.
 */
export class HomeStore {
  readonly homeDir: string;
  readonly registryPath: string;

  constructor(explicitHomeDir?: string) {
    this.homeDir = resolveMurasakiHome(explicitHomeDir);
    this.registryPath = path.join(this.homeDir, "registry.json");
  }

  getDesignSystemSandboxDir(id: string): string {
    return path.join(this.homeDir, "design-systems", id);
  }

  getDesignSystemStoreRootDir(): string {
    return path.join(this.homeDir, "store", "ds");
  }

  getDesignSystemStoreDir(id: string, version: string): string {
    return path.join(this.getDesignSystemStoreRootDir(), `${id}@${version}`);
  }

  getProjectSandboxDir(id: string): string {
    return path.join(this.homeDir, "projects", id);
  }

  getProjectWorktreesDir(projectId: string): string {
    return path.join(this.homeDir, "worktrees", projectId);
  }

  getProjectReviewWorktreesDir(projectId: string): string {
    return path.join(this.homeDir, "review-worktrees", projectId);
  }

  getDraftStatePath(projectId: string): string {
    return path.join(this.homeDir, "state", "drafts", `${projectId}.json`);
  }

  getRuntimeServersPath(): string {
    return path.join(this.homeDir, "runtime", "servers.json");
  }

  getProjectCommentsDir(projectId: string): string {
    return path.join(this.homeDir, "state", "comments", projectId);
  }

  getCommentsStatePath(projectId: string, draftId: string): string {
    return path.join(this.getProjectCommentsDir(projectId), `${draftId}.json`);
  }

  getProjectVariationsDir(projectId: string): string {
    return path.join(this.homeDir, "state", "variations", projectId);
  }

  getVariationsStatePath(projectId: string, draftId: string): string {
    return path.join(this.getProjectVariationsDir(projectId), `${draftId}.json`);
  }

  getReviewWorktreeDir(projectId: string, draftId: string): string {
    return path.join(this.getProjectReviewWorktreesDir(projectId), `${draftId}-v1`);
  }

  getProjectAcpDir(projectId: string): string {
    return path.join(this.homeDir, "state", "acp", projectId);
  }

  getAcpStatePath(projectId: string, draftId: string): string {
    return path.join(this.getProjectAcpDir(projectId), `${draftId}.json`);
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

  async readRegistry(): Promise<RegistryData> {
    if (!existsSync(this.registryPath)) {
      return emptyRegistry();
    }
    const raw = await readJsonFile(this.registryPath);
    return RegistrySchema.parse(raw);
  }

  async getDesignSystemEntry(id: string): Promise<RegisteredDesignSystem | undefined> {
    const registry = await this.readRegistry();
    return registry.designSystems[id];
  }

  async listDesignSystemEntries(
    options: { trashed?: TrashFilter } = {},
  ): Promise<RegisteredDesignSystem[]> {
    const filter = options.trashed ?? "active";
    const registry = await this.readRegistry();
    return Object.values(registry.designSystems)
      .filter((entry) => matchesTrashFilter(entry.trashedAt, filter))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async registerDesignSystem(entry: RegisteredDesignSystem): Promise<void> {
    const registry = await this.readRegistry();
    registry.designSystems[entry.id] = entry;
    await writeJsonAtomic(this.registryPath, registry);
  }

  async setDesignSystemTrashedAt(
    id: string,
    trashedAt: string | undefined,
  ): Promise<RegisteredDesignSystem | undefined> {
    const registry = await this.readRegistry();
    const existing = registry.designSystems[id];
    if (!existing) return undefined;
    const next: RegisteredDesignSystem = { ...existing };
    if (trashedAt) {
      next.trashedAt = trashedAt;
    } else {
      delete next.trashedAt;
    }
    registry.designSystems[id] = next;
    await writeJsonAtomic(this.registryPath, registry);
    return next;
  }

  async unregisterDesignSystem(id: string): Promise<void> {
    const registry = await this.readRegistry();
    delete registry.designSystems[id];
    await writeJsonAtomic(this.registryPath, registry);
  }

  async getProjectEntry(id: string): Promise<RegisteredProject | undefined> {
    const registry = await this.readRegistry();
    return registry.projects[id];
  }

  async listProjectEntries(options: { trashed?: TrashFilter } = {}): Promise<RegisteredProject[]> {
    const filter = options.trashed ?? "active";
    const registry = await this.readRegistry();
    return Object.values(registry.projects)
      .filter((entry) => matchesTrashFilter(entry.trashedAt, filter))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async registerProject(entry: RegisteredProject): Promise<void> {
    const registry = await this.readRegistry();
    registry.projects[entry.id] = entry;
    await writeJsonAtomic(this.registryPath, registry);
  }

  async setProjectTrashedAt(
    id: string,
    trashedAt: string | undefined,
  ): Promise<RegisteredProject | undefined> {
    const registry = await this.readRegistry();
    const existing = registry.projects[id];
    if (!existing) return undefined;
    const next: RegisteredProject = { ...existing };
    if (trashedAt) {
      next.trashedAt = trashedAt;
    } else {
      delete next.trashedAt;
    }
    registry.projects[id] = next;
    await writeJsonAtomic(this.registryPath, registry);
    return next;
  }

  async unregisterProject(id: string): Promise<void> {
    const registry = await this.readRegistry();
    delete registry.projects[id];
    await writeJsonAtomic(this.registryPath, registry);
  }
}
