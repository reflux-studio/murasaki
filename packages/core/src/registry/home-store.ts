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
});

export type RegisteredDesignSystem = z.infer<typeof RegisteredDesignSystemSchema>;

export const RegisteredProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sandboxPath: z.string().min(1),
  designSystemId: z.string().min(1),
  designSystemVersion: z.string().min(1),
  createdAt: z.string().min(1),
});

export type RegisteredProject = z.infer<typeof RegisteredProjectSchema>;

export const RegistrySchema = z.object({
  schemaVersion: z.literal("1"),
  designSystems: z.record(z.string(), RegisteredDesignSystemSchema),
  projects: z.record(z.string(), RegisteredProjectSchema).default({}),
});

export type RegistryData = z.infer<typeof RegistrySchema>;

/**
 * Resolve the Palladio home directory from explicit option, PALLADIO_HOME env var, or ~/.palladio.
 */
export function resolvePalladioHome(explicitHomeDir?: string): string {
  const configured = explicitHomeDir ?? process.env.PALLADIO_HOME;
  if (configured && configured.trim().length > 0) {
    return path.resolve(configured);
  }
  return path.join(os.homedir(), ".palladio");
}

function emptyRegistry(): RegistryData {
  return {
    schemaVersion: "1",
    designSystems: {},
    projects: {},
  };
}

/**
 * Persistent store managing the local Palladio registry under <homeDir>/registry.json.
 */
export class HomeStore {
  readonly homeDir: string;
  readonly registryPath: string;

  constructor(explicitHomeDir?: string) {
    this.homeDir = resolvePalladioHome(explicitHomeDir);
    this.registryPath = path.join(this.homeDir, "registry.json");
  }

  getDesignSystemSandboxDir(id: string): string {
    return path.join(this.homeDir, "design-systems", id);
  }

  getDesignSystemStoreDir(id: string, version: string): string {
    return path.join(this.homeDir, "store", "ds", `${id}@${version}`);
  }

  getProjectSandboxDir(id: string): string {
    return path.join(this.homeDir, "projects", id);
  }

  getProjectWorktreesDir(projectId: string): string {
    return path.join(this.homeDir, "worktrees", projectId);
  }

  getDraftStatePath(projectId: string): string {
    return path.join(this.homeDir, "state", "drafts", `${projectId}.json`);
  }

  getRuntimeServersPath(): string {
    return path.join(this.homeDir, "runtime", "servers.json");
  }

  getCommentsStatePath(projectId: string, draftId: string): string {
    return path.join(this.homeDir, "state", "comments", projectId, `${draftId}.json`);
  }

  getVariationsStatePath(projectId: string, draftId: string): string {
    return path.join(this.homeDir, "state", "variations", projectId, `${draftId}.json`);
  }

  getReviewWorktreeDir(projectId: string, draftId: string): string {
    return path.join(this.homeDir, "review-worktrees", projectId, `${draftId}-v1`);
  }

  getAcpStatePath(projectId: string, draftId: string): string {
    return path.join(this.homeDir, "state", "acp", projectId, `${draftId}.json`);
  }

  getStateDbPath(): string {
    return path.join(this.homeDir, "state", "palladio.db");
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

  async listDesignSystemEntries(): Promise<RegisteredDesignSystem[]> {
    const registry = await this.readRegistry();
    return Object.values(registry.designSystems).sort((a, b) => a.id.localeCompare(b.id));
  }

  async registerDesignSystem(entry: RegisteredDesignSystem): Promise<void> {
    const registry = await this.readRegistry();
    registry.designSystems[entry.id] = entry;
    await writeJsonAtomic(this.registryPath, registry);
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

  async listProjectEntries(): Promise<RegisteredProject[]> {
    const registry = await this.readRegistry();
    return Object.values(registry.projects).sort((a, b) => a.id.localeCompare(b.id));
  }

  async registerProject(entry: RegisteredProject): Promise<void> {
    const registry = await this.readRegistry();
    registry.projects[entry.id] = entry;
    await writeJsonAtomic(this.registryPath, registry);
  }

  async unregisterProject(id: string): Promise<void> {
    const registry = await this.readRegistry();
    delete registry.projects[id];
    await writeJsonAtomic(this.registryPath, registry);
  }
}
