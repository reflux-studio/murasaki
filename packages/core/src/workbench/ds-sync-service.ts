import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { compileDesignSystemLlmsTxt } from "../design-system/llms-compiler.js";
import { DesignSystemService } from "../design-system/service.js";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import { DraftService } from "../draft/service.js";
import { DesignSystemValidationError } from "../errors.js";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import {
  type DesignSystemSnapshot,
  type Foundation,
  FoundationSchema,
  type ProductComponent,
  ProductComponentSchema,
} from "../schemas/design-system.js";

export interface DesignSystemEditorServiceOptions {
  homeDir?: string;
  designSystemService?: DesignSystemService;
  projectService?: ProjectService;
  draftService?: DraftService;
}

export interface SaveComponentAndSyncInput {
  designSystemId: string;
  component: ProductComponent;
  tsxSource?: string;
  syncToProjects?: boolean;
  targetProjectIds?: string[];
}

export interface SyncedProjectTarget {
  projectId: string;
  sandboxPath: string;
  worktreePaths: string[];
}

export interface SaveComponentAndSyncResult {
  designSystemId: string;
  component: ProductComponent;
  syncedProjects: SyncedProjectTarget[];
}

function toPascalName(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Core service enabling interactive live editing of DesignSystem Foundation and
 * Product Components inside the Workbench with validated rollback and live propagation
 * to referencing Project sandboxes and active Draft worktrees.
 */
export class DesignSystemEditorService {
  readonly homeStore: HomeStore;
  readonly designSystemService: DesignSystemService;
  readonly projectService: ProjectService;
  readonly draftService: DraftService;

  constructor(options: DesignSystemEditorServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.projectService =
      options.projectService ??
      new ProjectService({
        homeDir: options.homeDir,
        designSystemService: this.designSystemService,
      });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
  }

  async saveFoundation(input: {
    designSystemId: string;
    foundation: Foundation;
    principlesMarkdown?: string;
  }): Promise<DesignSystemSnapshot> {
    const inspected = await this.designSystemService.inspect(input.designSystemId);
    const parsed = FoundationSchema.parse(input.foundation);
    const foundationPath = path.join(inspected.sandboxPath, "foundation", "foundation.json");
    const principlesPath = path.join(inspected.sandboxPath, "foundation", "principles.md");

    const prevFoundation = await readFile(foundationPath, "utf8");
    const prevPrinciples = existsSync(principlesPath)
      ? await readFile(principlesPath, "utf8")
      : null;

    try {
      await writeJsonAtomic(foundationPath, parsed);
      if (input.principlesMarkdown !== undefined) {
        await writeFileAtomic(principlesPath, input.principlesMarkdown);
      }
      const validation = await this.designSystemService.validate(input.designSystemId);
      if (!validation.valid) {
        throw new DesignSystemValidationError(input.designSystemId, validation.issues);
      }
      return (await this.designSystemService.inspect(input.designSystemId)).snapshot;
    } catch (error) {
      await writeFileAtomic(foundationPath, prevFoundation).catch(() => undefined);
      if (prevPrinciples !== null) {
        await writeFileAtomic(principlesPath, prevPrinciples).catch(() => undefined);
      }
      throw error;
    }
  }

  async saveComponentAndSync(
    input: SaveComponentAndSyncInput,
  ): Promise<SaveComponentAndSyncResult> {
    const inspected = await this.designSystemService.inspect(input.designSystemId);
    const component = ProductComponentSchema.parse(input.component);

    const componentsDir = path.join(inspected.sandboxPath, "components");
    await mkdir(componentsDir, { recursive: true });
    const compJsonPath = path.join(componentsDir, `${component.id}.component.json`);
    const hadPrev = existsSync(compJsonPath);
    const prevRaw = hadPrev ? await readFile(compJsonPath, "utf8") : null;

    try {
      await writeJsonAtomic(compJsonPath, component);
      const validation = await this.designSystemService.validate(input.designSystemId);
      if (!validation.valid) {
        throw new DesignSystemValidationError(input.designSystemId, validation.issues);
      }
    } catch (error) {
      if (prevRaw !== null) {
        await writeFileAtomic(compJsonPath, prevRaw).catch(() => undefined);
      }
      throw error;
    }

    const entryRelFile = component.entry?.file ?? `code/react/${toPascalName(component.id)}.tsx`;
    if (input.tsxSource !== undefined) {
      const targetDsFile = path.join(inspected.sandboxPath, entryRelFile);
      await mkdir(path.dirname(targetDsFile), { recursive: true });
      await writeFileAtomic(targetDsFile, input.tsxSource);
    }

    const syncedProjects: SyncedProjectTarget[] = [];
    if (input.syncToProjects !== false) {
      const latestDs = (await this.designSystemService.inspect(input.designSystemId)).snapshot;
      const projects = await this.projectService.list();
      const targetFilter = input.targetProjectIds ? new Set(input.targetProjectIds) : null;

      for (const project of projects) {
        if (!project.designSystems.some((ref) => ref.id === input.designSystemId)) {
          continue;
        }
        if (targetFilter && !targetFilter.has(project.id)) {
          continue;
        }

        const worktreeList = await this.draftService.list(project.id);
        const dirs = [project.sandboxPath, ...worktreeList.drafts.map((d) => d.worktreePath)];

        for (const targetDir of dirs) {
          if (!existsSync(targetDir)) {
            continue;
          }
          await writeJsonAtomic(
            path.join(targetDir, "src", "design-system", "snapshot.json"),
            latestDs,
          );
          await writeFileAtomic(
            path.join(targetDir, "src", "design-system", "llms.txt"),
            compileDesignSystemLlmsTxt(latestDs),
          );
          await writeFileAtomic(
            path.join(targetDir, "src", "styles", "tokens.css"),
            exportDtcgTokens(latestDs.tokens, "css"),
          );
          if (input.tsxSource !== undefined) {
            const relInsideComponents = entryRelFile.startsWith("code/react/")
              ? entryRelFile.slice("code/react/".length)
              : `${toPascalName(component.id)}.tsx`;
            const targetProjectFile = path.join(
              targetDir,
              "src",
              "components",
              relInsideComponents,
            );
            await mkdir(path.dirname(targetProjectFile), { recursive: true });
            await writeFileAtomic(targetProjectFile, input.tsxSource);
          }
        }

        syncedProjects.push({
          projectId: project.id,
          sandboxPath: project.sandboxPath,
          worktreePaths: worktreeList.drafts.map((d) => d.worktreePath),
        });
      }
    }

    return {
      designSystemId: input.designSystemId,
      component,
      syncedProjects,
    };
  }
}
