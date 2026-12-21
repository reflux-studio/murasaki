import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  capturePreviewRoute,
  DesignSystemIdSchema,
  DesignSystemNotFoundError,
  type DesignSystemRegistryService,
  DesignSystemValidationError,
  type DtcgTokenGroup,
  diffDesignSystemSnapshots,
  exportDtcgTokens,
  InvalidDesignSystemIdError,
  type MilestoneType,
  MurasakiError,
  PageCheckService,
  PreviewRuntimeManager,
  readRegistrySnapshot,
  resolveWorkspaceDesignSystem,
  type TargetPlatform,
  TimelineService,
  type TokenExportFormat,
  type TrashFilter,
  VersionNotFoundError,
  validateDesignSystemDir,
  WorkspaceService,
  type WorkspaceTemplateId,
  writeFileAtomic,
} from "@murasaki/core";
import { Command, Option } from "commander";

interface GlobalOptions {
  home?: string;
  json?: boolean;
}

interface CoreContext {
  homeDir: string;
  workspace: WorkspaceService;
  registry: DesignSystemRegistryService;
  timeline: TimelineService;
  pageCheck: PageCheckService;
  preview: PreviewRuntimeManager;
}

interface DsPublishOptions {
  workspace: string;
  ds?: string;
  bump: "patch" | "minor" | "major";
  title?: string;
  notes?: string;
}

function createCoreContext(opts: GlobalOptions): CoreContext {
  const workspace = new WorkspaceService({ homeDir: opts.home });
  const registry = workspace.registryService;
  const timeline = new TimelineService({
    homeDir: opts.home,
    workspaceService: workspace,
  });
  const preview = new PreviewRuntimeManager({
    homeDir: opts.home,
    workspaceService: workspace,
  });
  const pageCheck = new PageCheckService({
    homeDir: opts.home,
    workspaceService: workspace,
    previewManager: preview,
  });
  return {
    homeDir: workspace.homeStore.homeDir,
    workspace,
    registry,
    timeline,
    pageCheck,
    preview,
  };
}

function printOutput(opts: GlobalOptions, payload: unknown, humanText: string): void {
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanText}\n`);
  }
}

function formatErrorPayload(error: unknown): {
  code: string;
  message: string;
  details?: unknown;
} {
  if (error instanceof MurasakiError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  }
  if (error instanceof Error) {
    return {
      code: "UNEXPECTED_ERROR",
      message: error.message,
    };
  }
  return {
    code: "UNEXPECTED_ERROR",
    message: String(error),
  };
}

function parseCsv(value?: string): string[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function registerWorkspaceCommands(program: Command): void {
  const workspace = program.command("workspace").description("Manage unified Murasaki workspaces");

  workspace
    .command("init")
    .description("Initialize a new blank or preset Workspace")
    .argument("<workspaceId>", "Workspace slug id")
    .requiredOption("--name <name>", "Human-readable Workspace name")
    .option("--description <desc>", "Short Workspace description")
    .addOption(
      new Option("--template <template>", "Starter workspace template")
        .choices(["blank", "pitch-deck", "event-poster", "saas-app"])
        .default("blank"),
    )
    .option("--ds <dsId>", "Bind an external Registry DesignSystem by id")
    .option("--ds-version <semver>", "Pin the external DesignSystem SemVer version")
    .action(
      async (
        id: string,
        cmdOpts: {
          name: string;
          description?: string;
          template: WorkspaceTemplateId;
          ds?: string;
          dsVersion?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const summary = await createCoreContext(globals).workspace.init({
          id,
          name: cmdOpts.name,
          description: cmdOpts.description,
          template: cmdOpts.template,
          ...(cmdOpts.ds
            ? {
                designSystems: [
                  {
                    id: cmdOpts.ds,
                    ...(cmdOpts.dsVersion ? { version: cmdOpts.dsVersion } : {}),
                  },
                ],
              }
            : {}),
        });
        printOutput(
          globals,
          { ok: true, workspace: summary },
          `Initialized Workspace "${summary.id}" at ${summary.sandboxPath}`,
        );
      },
    );

  workspace
    .command("list")
    .description("List Workspaces (active, trashed, or all)")
    .addOption(
      new Option("--trash <filter>", "Trash filter")
        .choices(["active", "trashed", "all"])
        .default("active"),
    )
    .action(async (cmdOpts: { trash: TrashFilter }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const workspaces = await createCoreContext(globals).workspace.list({
        trashed: cmdOpts.trash,
      });
      const lines =
        workspaces.length === 0
          ? "No Workspaces registered."
          : workspaces
              .map(
                (item) =>
                  `${item.id}\t${item.trashedAt ? "trashed" : "active"}\t${item.name}\t${item.sandboxPath}`,
              )
              .join("\n");
      printOutput(globals, { ok: true, workspaces }, lines);
    });

  workspace
    .command("inspect")
    .description("Inspect a Workspace manifest, pages, and resolved DesignSystem")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const inspection = await ctx.workspace.inspect(workspaceId);
      const designSystem = await ctx.workspace.inspectResolvedDesignSystem(workspaceId);
      printOutput(
        globals,
        { ok: true, inspection, designSystem },
        `Workspace: ${inspection.manifest.id} (${inspection.manifest.name}) | Apps: ${inspection.manifest.apps.length} | Pages: ${inspection.pages.length}`,
      );
    });

  workspace
    .command("rename")
    .description("Rename a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .argument("<name>", "New human-readable Workspace name")
    .action(async (workspaceId: string, name: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const summary = await createCoreContext(globals).workspace.rename(workspaceId, name);
      printOutput(
        globals,
        { ok: true, workspace: summary },
        `Renamed Workspace to "${summary.name}"`,
      );
    });

  workspace
    .command("duplicate")
    .description("Duplicate a Workspace with an independent external Git store")
    .argument("<workspaceId>", "Source Workspace id")
    .option("--id <newId>", "Explicit new Workspace id")
    .option("--name <name>", "New Workspace name")
    .action(async (workspaceId: string, cmdOpts: { id?: string; name?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const summary = await createCoreContext(globals).workspace.duplicate(workspaceId, {
        ...(cmdOpts.id ? { id: cmdOpts.id } : {}),
        ...(cmdOpts.name ? { name: cmdOpts.name } : {}),
      });
      printOutput(
        globals,
        { ok: true, workspace: summary },
        `Duplicated Workspace "${workspaceId}" as "${summary.id}"`,
      );
    });

  workspace
    .command("trash")
    .description("Move a Workspace to Trash")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const summary = await createCoreContext(globals).workspace.trash(workspaceId);
      printOutput(
        globals,
        { ok: true, workspace: summary },
        `Moved Workspace "${workspaceId}" to Trash`,
      );
    });

  workspace
    .command("restore")
    .description("Restore a Workspace from Trash")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const summary = await createCoreContext(globals).workspace.restore(workspaceId);
      printOutput(globals, { ok: true, workspace: summary }, `Restored Workspace "${workspaceId}"`);
    });

  workspace
    .command("delete")
    .description("Permanently delete a Workspace, its external Git store, and state rows")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).workspace.deletePermanently(workspaceId);
      printOutput(globals, { ok: true, result }, `Deleted Workspace "${workspaceId}" permanently`);
    });

  workspace
    .command("create-app")
    .description("Create a new App inside a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .requiredOption("--name <name>", "App display name")
    .option("--id <appId>", "Explicit App id")
    .option("--targets <targets>", "Comma-separated target platforms", "web-desktop")
    .option("--ds <dsIds>", "Comma-separated bound DesignSystem ids")
    .action(
      async (
        workspaceId: string,
        cmdOpts: {
          name: string;
          id?: string;
          targets: string;
          ds?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const targets = parseCsv(cmdOpts.targets) as TargetPlatform[] | undefined;
        const designSystems = parseCsv(cmdOpts.ds);
        const result = await createCoreContext(globals).workspace.createApp(workspaceId, {
          ...(cmdOpts.id ? { id: cmdOpts.id } : {}),
          name: cmdOpts.name,
          ...(targets ? { targets } : {}),
          ...(designSystems ? { designSystems } : {}),
        });
        printOutput(
          globals,
          { ok: true, result },
          `Created App "${result.app.id}" (${result.app.name}) in Workspace "${workspaceId}"`,
        );
      },
    );

  workspace
    .command("update-app")
    .description("Update an App's name, target platforms, or bound DesignSystems")
    .argument("<workspaceId>", "Workspace id")
    .argument("<appId>", "App id")
    .option("--name <name>", "New App display name")
    .option("--targets <targets>", "Comma-separated target platforms")
    .option("--ds <dsIds>", "Comma-separated bound DesignSystem ids")
    .action(
      async (
        workspaceId: string,
        appId: string,
        cmdOpts: { name?: string; targets?: string; ds?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const targets = parseCsv(cmdOpts.targets) as TargetPlatform[] | undefined;
        const designSystems = parseCsv(cmdOpts.ds);
        const result = await createCoreContext(globals).workspace.updateApp(workspaceId, appId, {
          ...(cmdOpts.name ? { name: cmdOpts.name } : {}),
          ...(targets ? { targets } : {}),
          ...(designSystems ? { designSystems } : {}),
        });
        printOutput(globals, { ok: true, result }, `Updated App "${result.app.id}"`);
      },
    );

  workspace
    .command("delete-app")
    .description("Delete an App from a Workspace (may leave apps: [])")
    .argument("<workspaceId>", "Workspace id")
    .argument("<appId>", "App id")
    .action(async (workspaceId: string, appId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).workspace.deleteApp(workspaceId, appId);
      printOutput(
        globals,
        { ok: true, result },
        `Deleted App "${appId}" from Workspace "${workspaceId}"`,
      );
    });

  workspace
    .command("bind-ds")
    .description("Bind an external Registry DesignSystem to a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .argument("<dsId>", "DesignSystem id")
    .option("--version <semver>", "SemVer version to pin (defaults to latest)")
    .action(
      async (workspaceId: string, dsId: string, cmdOpts: { version?: string }, cmd: Command) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const result = await createCoreContext(globals).workspace.bindDesignSystem(
          workspaceId,
          dsId,
          cmdOpts.version,
        );
        printOutput(
          globals,
          { ok: true, result },
          `Bound DesignSystem "${dsId}"${cmdOpts.version ? `@${cmdOpts.version}` : ""} to Workspace "${workspaceId}"`,
        );
      },
    );

  workspace
    .command("unbind-ds")
    .description("Unbind an external DesignSystem from a Workspace and its Apps")
    .argument("<workspaceId>", "Workspace id")
    .argument("<dsId>", "DesignSystem id")
    .action(async (workspaceId: string, dsId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).workspace.unbindDesignSystem(
        workspaceId,
        dsId,
      );
      printOutput(
        globals,
        { ok: true, result },
        `Unbound DesignSystem "${dsId}" from Workspace "${workspaceId}"`,
      );
    });

  workspace
    .command("upgrade-ds")
    .description("Upgrade a Workspace's pinned DesignSystem to a target SemVer version")
    .argument("<workspaceId>", "Workspace id")
    .argument("<dsId>", "DesignSystem id")
    .argument("<targetVersion>", "Target SemVer version")
    .option("--preview", "Preview the diff without mutating the Workspace")
    .action(
      async (
        workspaceId: string,
        dsId: string,
        targetVersion: string,
        cmdOpts: { preview?: boolean },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const ctx = createCoreContext(globals);
        if (cmdOpts.preview) {
          const preview = await ctx.workspace.previewUpgrade(workspaceId, dsId, targetVersion);
          printOutput(
            globals,
            { ok: true, preview },
            `Upgrade preview: ${dsId} ${preview.currentVersion} -> ${preview.targetVersion}`,
          );
          return;
        }
        const result = await ctx.workspace.upgradeDesignSystem(workspaceId, dsId, targetVersion);
        printOutput(
          globals,
          { ok: true, result },
          `Upgraded Workspace "${workspaceId}" DesignSystem ${dsId} to v${result.toVersion}`,
        );
      },
    );

  workspace
    .command("timeline")
    .description("List structured milestones and auto-checkpoints for a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .option("--limit <limit>", "Maximum entries", (value) => Number.parseInt(value, 10))
    .action(async (workspaceId: string, cmdOpts: { limit?: number }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const timeline = await createCoreContext(globals).timeline.listTimeline({
        workspaceId,
        ...(cmdOpts.limit !== undefined ? { limit: cmdOpts.limit } : {}),
      });
      const lines = [
        `Head: ${timeline.headSha.slice(0, 7)} | Uncommitted: ${timeline.hasUncommittedChanges}`,
        ...timeline.milestones.map(
          (m) => `  [${m.type ?? "milestone"}] ${m.shortSha} ${m.title} (${m.createdAt})`,
        ),
      ].join("\n");
      printOutput(globals, { ok: true, timeline }, lines);
    });

  workspace
    .command("commit")
    .description("Record current Workspace changes as a structured milestone")
    .argument("<workspaceId>", "Workspace id")
    .addOption(
      new Option("--type <milestoneType>", "Milestone type")
        .choices(["milestone", "page", "system", "polish", "refactor"])
        .default("milestone"),
    )
    .requiredOption("--title <title>", "Short milestone title")
    .requiredOption("--summary <summary>", "Milestone summary")
    .option("--pages <pages>", "Comma-separated affected pages")
    .option("--system <updates>", "Comma-separated DesignSystem updates")
    .action(
      async (
        workspaceId: string,
        cmdOpts: {
          type: MilestoneType;
          title: string;
          summary: string;
          pages?: string;
          system?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const milestone = await createCoreContext(globals).timeline.commitMilestone({
          workspaceId,
          type: cmdOpts.type,
          title: cmdOpts.title,
          summary: cmdOpts.summary,
          pages: parseCsv(cmdOpts.pages),
          systemUpdates: parseCsv(cmdOpts.system),
        });
        printOutput(
          globals,
          { ok: true, milestone },
          `Committed ${milestone.type}: ${milestone.title} (${milestone.shortSha})`,
        );
      },
    );

  workspace
    .command("restore-snapshot")
    .description("Restore Workspace files to a milestone SHA or checkpoint ref")
    .argument("<workspaceId>", "Workspace id")
    .argument("<ref>", "Commit SHA or checkpoint ref")
    .action(async (workspaceId: string, ref: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).timeline.restoreSnapshot({
        workspaceId,
        ref,
      });
      printOutput(
        globals,
        { ok: true, result },
        `Restored Workspace "${workspaceId}" to ${result.restoredSha.slice(0, 7)}`,
      );
    });

  workspace
    .command("check")
    .description("Run the deterministic page health sensor on a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .option("--route <route>", "Route to inspect", "/")
    .option("--frame <frameId>", "Canvas frame id to inspect")
    .option("--run-typecheck", "Run TypeScript typecheck when available")
    .option("--skip-runtime", "Run static analysis only without headless browser")
    .action(
      async (
        workspaceId: string,
        cmdOpts: {
          route: string;
          frame?: string;
          runTypecheck?: boolean;
          skipRuntime?: boolean;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const report = await createCoreContext(globals).pageCheck.checkPage({
          workspaceId,
          route: cmdOpts.route,
          ...(cmdOpts.frame ? { frameId: cmdOpts.frame } : {}),
          runTypecheck: cmdOpts.runTypecheck,
          skipRuntime: cmdOpts.skipRuntime,
        });
        const human = [
          `Page Check (${workspaceId} ${report.route})`,
          `Floor: syntax=${report.floor.syntaxErrors.length} console=${report.floor.consoleErrors.length} brokenImgs=${report.floor.brokenImages.length} overflow=${report.floor.horizontalOverflows.length} lowContrast=${report.floor.lowContrastTexts.length}`,
          `Reflex: rawStyles=${report.reflex.rawStyleHardcodes.length} rawControls=${report.reflex.rawHtmlControls.length} slop=${report.reflex.slopSignals.length}`,
          `Delta: reused=[${report.delta.reusedComponents.join(",")}] unregistered=[${report.delta.unregisteredComponents.join(",")}]`,
        ].join("\n");
        printOutput(globals, { ok: true, report }, human);
      },
    );

  workspace
    .command("export")
    .description("Export static HTML bundle and HANDOFF.json for a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .requiredOption("--out <dir>", "Output directory")
    .action(async (workspaceId: string, cmdOpts: { out: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).workspace.exportWorkspace(
        workspaceId,
        path.resolve(cmdOpts.out),
      );
      printOutput(
        globals,
        { ok: true, result },
        `Exported Workspace "${workspaceId}" (${result.exportedFiles.length} file(s)) to ${result.outputDir}`,
      );
    });
}

function registerDsCommands(program: Command): void {
  const ds = program
    .command("ds")
    .description(
      "Manage Design Systems in the global immutable SemVer Registry or local Workspaces",
    );

  ds.command("list")
    .description("List Registry DesignSystems or local Workspace DesignSystems")
    .option("--workspace <workspaceId>", "List local DesignSystems inside a Workspace")
    .action(async (cmdOpts: { workspace?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      if (cmdOpts.workspace) {
        const entry = await ctx.workspace.requireWorkspaceEntry(cmdOpts.workspace);
        const dsIds = await ctx.workspace.listLocalDesignSystemIds(cmdOpts.workspace);
        const designSystems = [];
        for (const dsId of dsIds) {
          const dir = path.join(entry.sandboxPath, "design-systems", dsId);
          const validation = await validateDesignSystemDir(dir);
          designSystems.push({
            dsId,
            name: validation.snapshot?.manifest.name ?? dsId,
            valid: validation.valid,
            issueCount: validation.issues.length,
          });
        }
        const lines =
          designSystems.length === 0
            ? "No local DesignSystems found."
            : designSystems
                .map((item) => `${item.dsId}\t${item.valid ? "valid" : "invalid"}\t${item.name}`)
                .join("\n");
        printOutput(globals, { ok: true, workspaceId: cmdOpts.workspace, designSystems }, lines);
        return;
      }
      const designSystems = await ctx.registry.listRegistryDesignSystems();
      const lines =
        designSystems.length === 0
          ? "No DesignSystems published."
          : designSystems
              .map(
                (item) =>
                  `${item.dsId}\t${item.latestVersion ?? "unreleased"}\t${item.name}\t${item.assetCount} assets / ${item.tokenCount} tokens`,
              )
              .join("\n");
      printOutput(globals, { ok: true, designSystems }, lines);
    });

  ds.command("inspect")
    .description("Inspect a Registry SemVer snapshot or a local Workspace DesignSystem")
    .argument("<dsId>", "DesignSystem id")
    .option("--version <semver>", "Registry SemVer version (defaults to latest)")
    .option("--workspace <workspaceId>", "Inspect a local DesignSystem inside a Workspace")
    .action(
      async (dsId: string, cmdOpts: { version?: string; workspace?: string }, cmd: Command) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const ctx = createCoreContext(globals);
        if (cmdOpts.workspace) {
          if (!DesignSystemIdSchema.safeParse(dsId).success) {
            throw new InvalidDesignSystemIdError(dsId);
          }
          const entry = await ctx.workspace.requireWorkspaceEntry(cmdOpts.workspace);
          const dir = path.join(entry.sandboxPath, "design-systems", dsId);
          if (!existsSync(path.join(dir, "ds.json"))) {
            throw new DesignSystemNotFoundError(dsId);
          }
          const validation = await validateDesignSystemDir(dir);
          if (!validation.valid || !validation.snapshot) {
            throw new DesignSystemValidationError(dsId, validation.issues, dir);
          }
          const snapshot = validation.snapshot;
          printOutput(
            globals,
            {
              ok: true,
              dsId,
              source: "local",
              workspaceId: cmdOpts.workspace,
              snapshot,
            },
            `DesignSystem: ${dsId} (${snapshot.manifest.name}, local) | Assets: ${snapshot.assets.length} | DDRs: ${snapshot.ddrs.length}`,
          );
          return;
        }
        const versions = await ctx.registry.listPublishedVersions(dsId);
        if (versions.length === 0) {
          throw new DesignSystemNotFoundError(dsId);
        }
        const version = cmdOpts.version ?? versions[0]?.version;
        if (!version) {
          throw new DesignSystemNotFoundError(dsId);
        }
        const snapshot = await readRegistrySnapshot(ctx.homeDir, dsId, version);
        if (!snapshot) {
          throw new VersionNotFoundError(dsId, version);
        }
        const release = versions.find((item) => item.version === version) ?? null;
        printOutput(
          globals,
          { ok: true, dsId, version, source: "registry", snapshot, release },
          `DesignSystem: ${dsId} v${version} | Assets: ${snapshot.assets.length} | DDRs: ${snapshot.ddrs.length}`,
        );
      },
    );

  ds.command("validate")
    .description("Validate the local DesignSystem contract inside a Workspace")
    .requiredOption("--workspace <workspaceId>", "Workspace id")
    .option("--ds <dsId>", "Local DesignSystem id (defaults to the single local DesignSystem)")
    .action(async (cmdOpts: { workspace: string; ds?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).workspace.validateLocalDesignSystem(
        cmdOpts.workspace,
        cmdOpts.ds,
      );
      if (!result.valid) {
        process.exitCode = 1;
      }
      const target = cmdOpts.ds ? `"${cmdOpts.ds}"` : "local DesignSystem";
      const human = result.valid
        ? `${target} in Workspace "${cmdOpts.workspace}" is valid.`
        : `${target} in Workspace "${cmdOpts.workspace}" failed validation:\n${result.issues
            .map((issue) => `  - [${issue.layer}] ${issue.path}: ${issue.message}`)
            .join("\n")}`;
      printOutput(
        globals,
        {
          ok: result.valid,
          workspaceId: cmdOpts.workspace,
          dsId: cmdOpts.ds ?? null,
          ...result,
        },
        human,
      );
    });

  ds.command("publish")
    .description("Validate and publish a local Workspace DesignSystem to the global Registry")
    .requiredOption("--workspace <workspaceId>", "Workspace id")
    .option("--ds <dsId>", "Local DesignSystem id (auto-selected when the Workspace has one)")
    .addOption(
      new Option("--bump <level>", "SemVer bump level")
        .choices(["patch", "minor", "major"])
        .default("minor"),
    )
    .option("--title <title>", "Release title (defaults to deterministic diff summary)")
    .option("--notes <notes>", "Release notes (defaults to deterministic diff summary)")
    .action(async (cmdOpts: DsPublishOptions, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const preview = await ctx.workspace.previewLocalDesignSystemRelease(
        cmdOpts.workspace,
        cmdOpts.ds,
        cmdOpts.bump,
      );
      const title = cmdOpts.title?.trim() || preview.title;
      const notes = cmdOpts.notes?.trim() || preview.notes;
      const release = await ctx.workspace.publishLocalDesignSystem(
        cmdOpts.workspace,
        preview.dsId,
        cmdOpts.bump,
        {
          title,
          ...(notes ? { notes } : {}),
        },
      );
      printOutput(
        globals,
        {
          ok: true,
          release,
          summary: {
            title: preview.title,
            notes: preview.notes,
            recommendedBump: preview.recommendedBump,
          },
        },
        `Published ${release.dsId} v${release.version} (${release.name})`,
      );
    });

  ds.command("query")
    .description("Query DesignSystem assets and tokens for a Workspace")
    .requiredOption("--workspace <workspaceId>", "Workspace id")
    .option("--app <appId>", "Strictly scope to an App's explicit designSystems binding")
    .option("--ds <dsId>", "Scope to a single DesignSystem")
    .option("--collection <collectionId>", "Scope to a single collection")
    .addOption(
      new Option("--kind <kind>", "Result kind").choices(["all", "asset", "token"]).default("all"),
    )
    .option("--query <query>", "Free-text query")
    .action(
      async (
        cmdOpts: {
          workspace: string;
          app?: string;
          ds?: string;
          collection?: string;
          kind: "all" | "asset" | "token";
          query?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const ctx = createCoreContext(globals);
        await ctx.workspace.requireWorkspaceEntry(cmdOpts.workspace);
        const items = await ctx.registry.queryDesignSystem({
          workspaceId: cmdOpts.workspace,
          ...(cmdOpts.app ? { appId: cmdOpts.app } : {}),
          ...(cmdOpts.ds ? { dsId: cmdOpts.ds } : {}),
          ...(cmdOpts.collection ? { collectionId: cmdOpts.collection } : {}),
          kind: cmdOpts.kind,
          ...(cmdOpts.query !== undefined ? { query: cmdOpts.query } : {}),
        });
        printOutput(
          globals,
          { ok: true, count: items.length, items },
          `Query returned ${items.length} item(s)`,
        );
      },
    );

  ds.command("diff")
    .description(
      "Diff two Registry SemVer releases or compare a local Workspace DesignSystem against a Registry version",
    )
    .argument("<dsId>", "DesignSystem id")
    .argument("[fromVersion]", "Base SemVer version")
    .argument("[toVersion]", "Target SemVer version")
    .option("--workspace <workspaceId>", "Compare Workspace local DesignSystem as target")
    .option("--from <semver>", "Base SemVer version when using --workspace")
    .option("--to <semver>", "Target label override")
    .action(
      async (
        dsId: string,
        fromVersion: string | undefined,
        toVersion: string | undefined,
        cmdOpts: { workspace?: string; from?: string; to?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const ctx = createCoreContext(globals);
        const from = fromVersion ?? cmdOpts.from;
        const to = toVersion ?? cmdOpts.to;
        if (cmdOpts.workspace) {
          if (!DesignSystemIdSchema.safeParse(dsId).success) {
            throw new InvalidDesignSystemIdError(dsId);
          }
          const entry = await ctx.workspace.requireWorkspaceEntry(cmdOpts.workspace);
          const dir = path.join(entry.sandboxPath, "design-systems", dsId);
          if (!existsSync(path.join(dir, "ds.json"))) {
            throw new DesignSystemNotFoundError(dsId);
          }
          const validation = await validateDesignSystemDir(dir);
          if (!validation.valid || !validation.snapshot) {
            throw new DesignSystemValidationError(dsId, validation.issues, dir);
          }
          let baseVersion = from;
          if (!baseVersion) {
            baseVersion = (await ctx.registry.getLatestPublishedVersion(dsId)) ?? undefined;
          }
          const fromSnapshot = baseVersion
            ? await readRegistrySnapshot(ctx.homeDir, dsId, baseVersion)
            : null;
          if (baseVersion && !fromSnapshot) {
            throw new VersionNotFoundError(dsId, baseVersion);
          }
          const diff = diffDesignSystemSnapshots(fromSnapshot, validation.snapshot);
          printOutput(
            globals,
            {
              ok: true,
              dsId,
              fromVersion: baseVersion ?? null,
              toVersion: to ?? "local",
              diff,
            },
            `Diff ${dsId} ${baseVersion ?? "empty"} -> ${to ?? "local"}`,
          );
          return;
        }
        if (!from || !to) {
          throw new MurasakiError(
            "INVALID_INPUT",
            "Provide <fromVersion> and <toVersion> for Registry diff, or use --workspace <workspaceId>.",
          );
        }
        const fromSnapshot = await readRegistrySnapshot(ctx.homeDir, dsId, from);
        if (!fromSnapshot) {
          throw new VersionNotFoundError(dsId, from);
        }
        const toSnapshot = await readRegistrySnapshot(ctx.homeDir, dsId, to);
        if (!toSnapshot) {
          throw new VersionNotFoundError(dsId, to);
        }
        const diff = diffDesignSystemSnapshots(fromSnapshot, toSnapshot);
        printOutput(
          globals,
          { ok: true, dsId, fromVersion: from, toVersion: to, diff },
          `Diff ${dsId} ${from} -> ${to}`,
        );
      },
    );

  ds.command("export-tokens")
    .description("Compile W3C DTCG tokens to CSS, Tailwind, SwiftUI, Compose, or Qt QSS")
    .argument("<dsId>", "DesignSystem id")
    .option("--version <semver>", "Export tokens from a specific Registry SemVer version")
    .option(
      "--workspace <workspaceId>",
      "Export from a local Workspace DesignSystem or merged Workspace DS",
    )
    .option("--app <appId>", "App-scoped merged tokens inside a Workspace")
    .addOption(
      new Option("--format <format>", "Target output format")
        .choices(["css", "tailwind", "swiftui", "compose", "qss", "all"])
        .default("css"),
    )
    .option("--out <path>", "Write exported output to a file path (or directory when --format all)")
    .action(
      async (
        dsId: string,
        cmdOpts: {
          version?: string;
          workspace?: string;
          app?: string;
          format: TokenExportFormat | "all";
          out?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const ctx = createCoreContext(globals);
        let tokens: DtcgTokenGroup;
        let version: string | null = null;
        if (cmdOpts.workspace) {
          const entry = await ctx.workspace.requireWorkspaceEntry(cmdOpts.workspace);
          if (cmdOpts.version) {
            if (!DesignSystemIdSchema.safeParse(dsId).success) {
              throw new InvalidDesignSystemIdError(dsId);
            }
            const snapshot = await readRegistrySnapshot(ctx.homeDir, dsId, cmdOpts.version);
            if (!snapshot) {
              throw new VersionNotFoundError(dsId, cmdOpts.version);
            }
            tokens = snapshot.tokens;
            version = cmdOpts.version;
          } else {
            if (!DesignSystemIdSchema.safeParse(dsId).success) {
              throw new InvalidDesignSystemIdError(dsId);
            }
            const localDir = path.join(entry.sandboxPath, "design-systems", dsId);
            if (existsSync(path.join(localDir, "ds.json"))) {
              const validation = await validateDesignSystemDir(localDir);
              if (!validation.valid || !validation.snapshot) {
                throw new DesignSystemValidationError(dsId, validation.issues, localDir);
              }
              tokens = validation.snapshot.tokens;
            } else {
              const resolved = await resolveWorkspaceDesignSystem({
                workspaceDir: entry.sandboxPath,
                appId: cmdOpts.app,
                homeDir: ctx.homeDir,
              });
              tokens = resolved.snapshot.tokens;
            }
          }
        } else {
          let resolvedVersion = cmdOpts.version;
          if (!resolvedVersion) {
            const versions = await ctx.registry.listPublishedVersions(dsId);
            if (versions.length === 0) {
              throw new DesignSystemNotFoundError(dsId);
            }
            resolvedVersion = versions[0]?.version;
          }
          if (!resolvedVersion) {
            throw new DesignSystemNotFoundError(dsId);
          }
          const snapshot = await readRegistrySnapshot(ctx.homeDir, dsId, resolvedVersion);
          if (!snapshot) {
            throw new VersionNotFoundError(dsId, resolvedVersion);
          }
          tokens = snapshot.tokens;
          version = resolvedVersion;
        }

        if (cmdOpts.format === "all") {
          const allTargets: Array<{ format: TokenExportFormat; filename: string }> = [
            { format: "css", filename: "tokens.css" },
            { format: "tailwind", filename: "tokens.tailwind.css" },
            { format: "swiftui", filename: "MurasakiTokens.swift" },
            { format: "compose", filename: "MurasakiTokens.kt" },
            { format: "qss", filename: "tokens.qss" },
          ];
          const outputs: Record<string, string> = {};
          const outDir = cmdOpts.out ? path.resolve(cmdOpts.out) : null;
          if (outDir) {
            await mkdir(outDir, { recursive: true });
          }
          for (const target of allTargets) {
            const compiled = exportDtcgTokens(tokens, target.format);
            outputs[target.filename] = compiled;
            if (outDir) {
              await writeFileAtomic(path.join(outDir, target.filename), compiled);
            }
          }
          printOutput(
            globals,
            {
              ok: true,
              dsId,
              version,
              format: "all",
              files: Object.keys(outputs),
              outDir,
            },
            outDir
              ? `Exported all token formats to ${outDir}`
              : `Compiled ${Object.keys(outputs).length} token files`,
          );
          return;
        }

        const compiled = exportDtcgTokens(tokens, cmdOpts.format);
        if (cmdOpts.out) {
          const outPath = path.resolve(cmdOpts.out);
          await mkdir(path.dirname(outPath), { recursive: true });
          await writeFileAtomic(outPath, compiled);
        }
        printOutput(
          globals,
          {
            ok: true,
            dsId,
            version,
            format: cmdOpts.format,
            output: compiled,
            outFile: cmdOpts.out ?? null,
          },
          cmdOpts.out ? `Exported ${cmdOpts.format} tokens to ${cmdOpts.out}` : compiled,
        );
      },
    );
}

function registerPreviewCommands(program: Command): void {
  const preview = program.command("preview").description("Control local Workspace preview servers");

  preview
    .command("start")
    .description("Start (or reuse) the preview server for a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const rec = await createCoreContext(globals).preview.start({ workspaceId });
      printOutput(globals, { ok: true, workspaceId, server: rec }, `Preview running at ${rec.url}`);
    });

  preview
    .command("stop")
    .description("Stop the preview server for a Workspace")
    .argument("<workspaceId>", "Workspace id")
    .action(async (workspaceId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).preview.stop({ workspaceId });
      printOutput(
        globals,
        { ok: true, workspaceId, ...result },
        result.stopped
          ? `Stopped preview server for "${workspaceId}"`
          : `No preview server was running for "${workspaceId}"`,
      );
    });

  preview
    .command("status")
    .description("Show preview server status for all Workspaces or one Workspace")
    .argument("[workspaceId]", "Optional Workspace id")
    .action(async (workspaceId: string | undefined, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const all = await createCoreContext(globals).preview.status();
      const servers = workspaceId ? all.filter((item) => item.workspaceId === workspaceId) : all;
      const lines =
        servers.length === 0
          ? "No preview servers registered."
          : servers
              .map(
                (item) => `${item.workspaceId}\t${item.alive ? "running" : "stale"}\t${item.url}`,
              )
              .join("\n");
      printOutput(globals, { ok: true, servers }, lines);
    });

  preview
    .command("capture")
    .description("Capture desktop and narrow screenshots for a Workspace route")
    .argument("<workspaceId>", "Workspace id")
    .requiredOption("--out <dir>", "Screenshot output directory")
    .option("--route <route>", "Route path", "/")
    .action(async (workspaceId: string, cmdOpts: { out: string; route: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const server = await ctx.preview.start({ workspaceId });
      const result = await capturePreviewRoute({
        baseUrl: server.url,
        route: cmdOpts.route,
        outputDir: path.resolve(cmdOpts.out),
      });
      printOutput(
        globals,
        { ok: true, workspaceId, capture: result },
        `Captured ${result.screenshots.length} viewport(s) at ${cmdOpts.out}`,
      );
    });
}

export function createCliProgram(): Command {
  const program = new Command();
  program
    .name("murasaki")
    .description("Murasaki — Personal Design Engineering Studio CLI")
    .version("0.2.0", "-V, --cli-version")
    .option("--home <dir>", "Override MURASAKI_HOME directory")
    .option("--json", "Output machine-readable JSON");

  registerWorkspaceCommands(program);
  registerDsCommands(program);
  registerPreviewCommands(program);
  return program;
}

export async function runCli(argv: string[]): Promise<number> {
  const program = createCliProgram();
  program.exitOverride();
  try {
    await program.parseAsync(argv);
    return typeof process.exitCode === "number" ? process.exitCode : 0;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "commander.helpDisplayed"
    ) {
      return 0;
    }
    const jsonMode = argv.includes("--json");
    const payload = formatErrorPayload(error);
    if (jsonMode) {
      process.stderr.write(`${JSON.stringify({ ok: false, error: payload }, null, 2)}\n`);
    } else {
      process.stderr.write(`Error [${payload.code}]: ${payload.message}\n`);
    }
    process.exitCode = 1;
    return 1;
  }
}
