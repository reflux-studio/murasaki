import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  type AssetKind,
  capturePreviewRoute,
  DesignSystemService,
  exportDtcgTokens,
  type MilestoneType,
  MurasakiError,
  PageCheckService,
  PreviewRuntimeManager,
  ProjectService,
  type ReleaseBump,
  TimelineService,
  type TokenExportFormat,
  writeFileAtomic,
} from "@murasaki/core";
import { Command, Option } from "commander";

interface GlobalOptions {
  home?: string;
  json?: boolean;
}

interface CoreContext {
  ds: DesignSystemService;
  project: ProjectService;
  timeline: TimelineService;
  pageCheck: PageCheckService;
  preview: PreviewRuntimeManager;
}

function createCoreContext(opts: GlobalOptions): CoreContext {
  const ds = new DesignSystemService({ homeDir: opts.home });
  const project = new ProjectService({ homeDir: opts.home, designSystemService: ds });
  const timeline = new TimelineService({
    homeDir: opts.home,
    projectService: project,
    designSystemService: ds,
  });
  const preview = new PreviewRuntimeManager({
    homeDir: opts.home,
    designSystemService: ds,
    projectService: project,
  });
  const pageCheck = new PageCheckService({
    homeDir: opts.home,
    projectService: project,
    previewManager: preview,
  });
  return { ds, project, timeline, pageCheck, preview };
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

function registerDsCommands(program: Command): void {
  const ds = program
    .command("ds")
    .description("Manage independent DesignSystem workspaces and SemVer releases");

  ds.command("init")
    .description("Initialize a new isolated DesignSystem workspace")
    .argument("<id>", "DesignSystem slug id (e.g. acme-ds)")
    .requiredOption("--name <name>", "Human-readable DesignSystem name")
    .option("--description <desc>", "Short description of the DesignSystem")
    .action(async (id: string, cmdOpts: { name: string; description?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const summary = await createCoreContext(globals).ds.init({
        id,
        name: cmdOpts.name,
        description: cmdOpts.description,
      });
      printOutput(
        globals,
        { ok: true, designSystem: summary },
        `Initialized DesignSystem "${summary.id}" at ${summary.sandboxPath}`,
      );
    });

  ds.command("list")
    .description("List registered DesignSystems")
    .action(async (_cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const designSystems = await createCoreContext(globals).ds.list();
      const lines =
        designSystems.length === 0
          ? "No DesignSystems registered."
          : designSystems
              .map(
                (item) =>
                  `${item.id}\t${item.currentVersion ?? "unreleased"}\t${item.name}\t${item.sandboxPath}`,
              )
              .join("\n");
      printOutput(globals, { ok: true, designSystems }, lines);
    });

  ds.command("validate")
    .description("Validate the DesignSystem contract and tokens")
    .argument("<id>", "DesignSystem id")
    .action(async (id: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).ds.validate(id);
      if (!result.valid) {
        process.exitCode = 1;
      }
      const human = result.valid
        ? `DesignSystem "${id}" is valid.`
        : `DesignSystem "${id}" failed validation:\n${result.issues
            .map((issue) => `  - [${issue.layer}] ${issue.path}: ${issue.message}`)
            .join("\n")}`;
      printOutput(globals, { ok: result.valid, id, ...result }, human);
    });

  ds.command("inspect")
    .description("Inspect a DesignSystem workspace or immutable SemVer release snapshot")
    .argument("<id>", "DesignSystem id")
    .option("--version <semver>", "Inspect a specific released SemVer version")
    .action(async (id: string, cmdOpts: { version?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const inspection = await createCoreContext(globals).ds.inspect(id, {
        version: cmdOpts.version,
      });
      const human = [
        `DesignSystem: ${inspection.id} (${inspection.source}${inspection.version ? ` v${inspection.version}` : ""})`,
        `Components: ${inspection.snapshot.components.length} | Patterns: ${inspection.snapshot.patterns.length} | Exemplars: ${inspection.snapshot.exemplars.length}`,
      ].join("\n");
      printOutput(globals, { ok: true, ...inspection }, human);
    });

  ds.command("release")
    .description("Validate and atomically publish a SemVer release for a DesignSystem")
    .argument("<id>", "DesignSystem id")
    .option("--version <semver>", "Explicit SemVer version to publish")
    .addOption(
      new Option("--bump <level>", "SemVer bump level").choices(["patch", "minor", "major"]),
    )
    .option("--notes <notes>", "Release notes")
    .action(
      async (
        id: string,
        cmdOpts: { version?: string; bump?: ReleaseBump; notes?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const release = await createCoreContext(globals).ds.release(id, {
          version: cmdOpts.version,
          bump: cmdOpts.bump,
          notes: cmdOpts.notes,
        });
        printOutput(
          globals,
          { ok: true, release },
          `Released ${release.id} ${release.tag} (${release.commitSha.slice(0, 7)})`,
        );
      },
    );

  ds.command("versions")
    .description("List published SemVer versions for a DesignSystem")
    .argument("<id>", "DesignSystem id")
    .action(async (id: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const versions = await createCoreContext(globals).ds.listVersions(id);
      const human =
        versions.length === 0
          ? `DesignSystem "${id}" has no published releases.`
          : versions
              .map((v) => `${v.version}\t${v.tag}\t${v.releasedAt}${v.notes ? `\t${v.notes}` : ""}`)
              .join("\n");
      printOutput(globals, { ok: true, id, versions }, human);
    });

  ds.command("diff")
    .description("Diff two published SemVer releases of a DesignSystem")
    .argument("<id>", "DesignSystem id")
    .argument("<fromVersion>", "Base SemVer version")
    .argument("<toVersion>", "Target SemVer version")
    .action(
      async (id: string, fromVersion: string, toVersion: string, _opts: unknown, cmd: Command) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const diff = await createCoreContext(globals).ds.diffVersions(id, fromVersion, toVersion);
        printOutput(
          globals,
          { ok: true, id, diff },
          `Diff ${id} ${diff.fromVersion} -> ${diff.toVersion}`,
        );
      },
    );

  ds.command("export-tokens")
    .description("Compile W3C DTCG tokens to CSS, Tailwind, SwiftUI, Compose, or Qt QSS")
    .argument("<id>", "DesignSystem id")
    .option("--version <semver>", "Export tokens from a specific SemVer version")
    .addOption(
      new Option("--format <format>", "Target output format")
        .choices(["css", "tailwind", "swiftui", "compose", "qss", "all"])
        .default("css"),
    )
    .option("--out <path>", "Write exported output to a file path (or directory when --format all)")
    .action(
      async (
        id: string,
        cmdOpts: { version?: string; format: TokenExportFormat | "all"; out?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const inspection = await createCoreContext(globals).ds.inspect(id, {
          version: cmdOpts.version,
        });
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
            const compiled = exportDtcgTokens(inspection.snapshot.tokens, target.format);
            outputs[target.filename] = compiled;
            if (outDir) {
              await writeFileAtomic(path.join(outDir, target.filename), compiled);
            }
          }
          printOutput(
            globals,
            { ok: true, id, format: "all", files: Object.keys(outputs), outDir },
            outDir
              ? `Exported all token formats to ${outDir}`
              : `Compiled ${Object.keys(outputs).length} token files`,
          );
          return;
        }
        const compiled = exportDtcgTokens(inspection.snapshot.tokens, cmdOpts.format);
        if (cmdOpts.out) {
          const outPath = path.resolve(cmdOpts.out);
          await mkdir(path.dirname(outPath), { recursive: true });
          await writeFileAtomic(outPath, compiled);
        }
        printOutput(
          globals,
          { ok: true, id, format: cmdOpts.format, output: compiled, outFile: cmdOpts.out ?? null },
          cmdOpts.out ? `Exported ${cmdOpts.format} tokens to ${cmdOpts.out}` : compiled,
        );
      },
    );
}

function registerProjectCommands(program: Command): void {
  const project = program
    .command("project")
    .description("Manage isolated pure-UI Project workspaces");

  project
    .command("init")
    .description("Initialize a new Project workspace")
    .argument("<id>", "Project slug id")
    .requiredOption("--name <name>", "Human-readable Project name")
    .option("--description <desc>", "Short project description")
    .option("--ds <designSystemId>", "Optional DesignSystem id to bind")
    .option("--ds-version <semver>", "Optional DesignSystem SemVer version")
    .action(
      async (
        id: string,
        cmdOpts: { name: string; description?: string; ds?: string; dsVersion?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const summary = await createCoreContext(globals).project.init({
          id,
          name: cmdOpts.name,
          description: cmdOpts.description,
          designSystemId: cmdOpts.ds,
          designSystemVersion: cmdOpts.dsVersion,
        });
        printOutput(
          globals,
          { ok: true, project: summary },
          `Initialized Project "${summary.id}" at ${summary.sandboxPath}`,
        );
      },
    );

  project
    .command("list")
    .description("List registered Projects")
    .action(async (_cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const projects = await createCoreContext(globals).project.list();
      const lines =
        projects.length === 0
          ? "No Projects registered."
          : projects.map((p) => `${p.id}\t${p.name}\t${p.sandboxPath}`).join("\n");
      printOutput(globals, { ok: true, projects }, lines);
    });

  project
    .command("inspect")
    .description("Inspect a Project workspace and its resolved DesignSystem")
    .argument("<id>", "Project id")
    .action(async (id: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const inspection = await createCoreContext(globals).project.inspect(id);
      printOutput(
        globals,
        { ok: true, inspection },
        `Project: ${inspection.manifest.id} (${inspection.pages.length} page(s))`,
      );
    });

  project
    .command("upgrade")
    .description("Upgrade a Project's pinned DesignSystem snapshot to a newer SemVer release")
    .argument("<id>", "Project id")
    .argument("<targetVersion>", "Target DesignSystem SemVer version")
    .option("--ds <designSystemId>", "Explicit DesignSystem id when multiple are bound")
    .action(async (id: string, targetVersion: string, cmdOpts: { ds?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).project.upgradeDesignSystem(
        id,
        targetVersion,
        cmdOpts.ds,
      );
      printOutput(
        globals,
        { ok: true, result },
        `Upgraded Project "${id}" DesignSystem to v${result.toVersion}`,
      );
    });

  project
    .command("export")
    .description("Export static HTML bundle and HANDOFF.json for a Project")
    .argument("<id>", "Project id")
    .requiredOption("--out <dir>", "Output directory")
    .action(async (id: string, cmdOpts: { out: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).project.exportProject(id, cmdOpts.out);
      printOutput(
        globals,
        { ok: true, result },
        `Exported Project "${id}" (${result.exportedFiles.length} file(s)) to ${result.outputDir}`,
      );
    });
}

function registerTimelineAndCheckCommands(program: Command): void {
  program
    .command("commit")
    .description("Record current workspace changes as a structured milestone")
    .argument("<assetId>", "Project or DesignSystem id")
    .addOption(
      new Option("--kind <assetKind>", "Asset kind")
        .choices(["project", "design-system"])
        .default("project"),
    )
    .addOption(
      new Option("--type <milestoneType>", "Milestone type")
        .choices(["milestone", "page", "system", "polish", "refactor"])
        .default("milestone"),
    )
    .requiredOption("--title <title>", "Short milestone title")
    .requiredOption("--summary <summary>", "Milestone summary")
    .option("--pages <pages>", "Comma-separated pages")
    .option("--system <updates>", "Comma-separated design system updates")
    .addOption(
      new Option("--bump <level>", "Optional SemVer bump for design-system").choices([
        "patch",
        "minor",
        "major",
      ]),
    )
    .action(
      async (
        assetId: string,
        cmdOpts: {
          kind: AssetKind;
          type: MilestoneType;
          title: string;
          summary: string;
          pages?: string;
          system?: string;
          bump?: ReleaseBump;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const milestone = await createCoreContext(globals).timeline.commitMilestone({
          assetKind: cmdOpts.kind,
          assetId,
          type: cmdOpts.type,
          title: cmdOpts.title,
          summary: cmdOpts.summary,
          pages: cmdOpts.pages
            ?.split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          systemUpdates: cmdOpts.system
            ?.split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          releaseBump: cmdOpts.bump,
        });
        printOutput(
          globals,
          { ok: true, milestone },
          `Committed ${milestone.type}: ${milestone.title} (${milestone.shortSha})`,
        );
      },
    );

  program
    .command("timeline")
    .description("List structured milestones and auto-checkpoints for a workspace")
    .argument("<assetId>", "Project or DesignSystem id")
    .addOption(
      new Option("--kind <assetKind>", "Asset kind")
        .choices(["project", "design-system"])
        .default("project"),
    )
    .action(async (assetId: string, cmdOpts: { kind: AssetKind }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const timeline = await createCoreContext(globals).timeline.listTimeline({
        assetKind: cmdOpts.kind,
        assetId,
      });
      const lines = [
        `Head: ${timeline.headSha.slice(0, 7)} | Uncommitted: ${timeline.hasUncommittedChanges}`,
        ...timeline.milestones.map(
          (m) => `  [${m.type ?? "milestone"}] ${m.shortSha} ${m.title} (${m.createdAt})`,
        ),
      ].join("\n");
      printOutput(globals, { ok: true, timeline }, lines);
    });

  program
    .command("restore")
    .description("Safely restore workspace files to a milestone SHA or auto-checkpoint ref")
    .argument("<assetId>", "Project or DesignSystem id")
    .argument("<ref>", "Commit SHA or checkpoint ref")
    .addOption(
      new Option("--kind <assetKind>", "Asset kind")
        .choices(["project", "design-system"])
        .default("project"),
    )
    .action(async (assetId: string, ref: string, cmdOpts: { kind: AssetKind }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const result = await createCoreContext(globals).timeline.restoreSnapshot({
        assetKind: cmdOpts.kind,
        assetId,
        ref,
      });
      printOutput(
        globals,
        { ok: true, result },
        `Restored "${assetId}" to ${result.restoredSha.slice(0, 7)}`,
      );
    });

  program
    .command("check")
    .description("Run the deterministic page health sensor on a Project")
    .argument("<projectId>", "Project id")
    .option("--route <route>", "Route to inspect", "/")
    .option("--skip-runtime", "Run static analysis only without headless browser")
    .action(
      async (
        projectId: string,
        cmdOpts: { route: string; skipRuntime?: boolean },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const report = await createCoreContext(globals).pageCheck.checkPage({
          projectId,
          route: cmdOpts.route,
          skipRuntime: cmdOpts.skipRuntime,
        });
        const human = [
          `Page Check (${projectId} ${report.route})`,
          `Floor: syntax=${report.floor.syntaxErrors.length} console=${report.floor.consoleErrors.length} brokenImgs=${report.floor.brokenImages.length} overflow=${report.floor.horizontalOverflows.length} lowContrast=${report.floor.lowContrastTexts.length}`,
          `Reflex: rawStyles=${report.reflex.rawStyleHardcodes.length} rawControls=${report.reflex.rawHtmlControls.length} slop=${report.reflex.slopSignals.length}`,
          `Delta: reused=[${report.delta.reusedComponents.join(",")}] unregistered=[${report.delta.unregisteredComponents.join(",")}]`,
        ].join("\n");
        printOutput(globals, { ok: true, report }, human);
      },
    );

  const preview = program.command("preview").description("Control local preview servers");
  preview
    .command("start")
    .argument("<projectId>", "Project id")
    .action(async (projectId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const rec = await createCoreContext(globals).preview.start({ projectId });
      printOutput(globals, { ok: true, server: rec }, `Preview running at ${rec.url}`);
    });
  preview
    .command("capture")
    .argument("<projectId>", "Project id")
    .requiredOption("--out <dir>", "Screenshot output dir")
    .option("--route <route>", "Route path", "/")
    .action(async (projectId: string, cmdOpts: { out: string; route: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const server = await ctx.preview.start({ projectId });
      try {
        const result = await capturePreviewRoute({
          baseUrl: server.url,
          route: cmdOpts.route,
          outputDir: path.resolve(cmdOpts.out),
        });
        printOutput(
          globals,
          { ok: true, capture: result },
          `Captured ${result.screenshots.length} viewport(s) at ${cmdOpts.out}`,
        );
      } finally {
        await ctx.preview.stop({ projectId });
      }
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

  registerDsCommands(program);
  registerProjectCommands(program);
  registerTimelineAndCheckCommands(program);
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
