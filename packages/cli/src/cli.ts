import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  AuditService,
  capturePreviewRoute,
  DesignSystemService,
  type DraftAssetKind,
  DraftService,
  exportDtcgTokens,
  GovernanceProposalKindSchema,
  GovernanceProposalScopeSchema,
  GovernanceService,
  MurasakiError,
  PreviewRuntimeManager,
  ProjectService,
  type ReleaseBump,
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
  draft: DraftService;
  audit: AuditService;
  governance: GovernanceService;
  preview: PreviewRuntimeManager;
}

function createCoreContext(opts: GlobalOptions): CoreContext {
  const ds = new DesignSystemService({ homeDir: opts.home });
  const project = new ProjectService({ homeDir: opts.home, designSystemService: ds });
  const draft = new DraftService({
    homeDir: opts.home,
    projectService: project,
    designSystemService: ds,
  });
  const audit = new AuditService({
    homeDir: opts.home,
    projectService: project,
    draftService: draft,
  });
  const governance = new GovernanceService({
    homeDir: opts.home,
    designSystemService: ds,
    projectService: project,
    draftService: draft,
  });
  const preview = new PreviewRuntimeManager({
    homeDir: opts.home,
    designSystemService: ds,
    projectService: project,
    draftService: draft,
  });
  return { ds, project, draft, audit, governance, preview };
}

function printOutput(opts: GlobalOptions, payload: unknown, humanText: string): void {
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanText}\n`);
  }
}

async function parseJsonOrFile(value: string): Promise<Record<string, unknown>> {
  const trimmed = value.trim();
  const raw = trimmed.startsWith("{") ? trimmed : await readFile(path.resolve(trimmed), "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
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
    .description("Manage independent DesignSystem sandboxes and SemVer releases");

  ds.command("init")
    .description("Initialize a new isolated DesignSystem sandbox")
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
    .description("Validate the five-layer DesignSystem contract and DDR ledger")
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
    .description("Inspect a DesignSystem working sandbox or immutable SemVer release snapshot")
    .argument("<id>", "DesignSystem id")
    .option("--version <semver>", "Inspect a specific released SemVer version")
    .action(async (id: string, cmdOpts: { version?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const inspection = await createCoreContext(globals).ds.inspect(id, {
        version: cmdOpts.version,
      });
      const human = [
        `DesignSystem: ${inspection.id} (${inspection.source}${inspection.version ? ` v${inspection.version}` : ""})`,
        `Components: ${inspection.snapshot.components.length} | Patterns: ${inspection.snapshot.patterns.length} | Exemplars: ${inspection.snapshot.exemplars.length} | DDRs: ${inspection.snapshot.ddrs.length}`,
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
    .description("Show semantic diff between two published SemVer releases of a DesignSystem")
    .argument("<id>", "DesignSystem id")
    .argument("<fromVersion>", "Base SemVer version")
    .argument("<toVersion>", "Target SemVer version")
    .action(
      async (
        id: string,
        fromVersion: string,
        toVersion: string,
        _cmdOpts: unknown,
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const diff = await createCoreContext(globals).ds.diffVersions(id, fromVersion, toVersion);
        const human = [
          `Diff ${id}: ${diff.fromVersion} -> ${diff.toVersion}`,
          `Foundation changed: ${diff.foundationChanged}`,
          `Tokens +${diff.tokens.added.length} -${diff.tokens.removed.length} ~${diff.tokens.changed.length}`,
          `Components +${diff.components.added.length} -${diff.components.removed.length} ~${diff.components.changed.length}`,
          `Patterns +${diff.patterns.added.length} -${diff.patterns.removed.length} ~${diff.patterns.changed.length}`,
          `Exemplars +${diff.exemplars.added.length} -${diff.exemplars.removed.length} ~${diff.exemplars.changed.length}`,
          `DDRs +${diff.ddrs.added.length} -${diff.ddrs.removed.length} status:${diff.ddrs.statusChanged.length}`,
        ].join("\n");
        printOutput(globals, { ok: true, diff }, human);
      },
    );

  ds.command("export-tokens")
    .description("Compile W3C DTCG tokens to CSS, Tailwind, SwiftUI, Compose, or Qt QSS")
    .argument("<id>", "DesignSystem id")
    .option("--version <semver>", "Export tokens from a specific SemVer version")
    .addOption(
      new Option("--format <fmt>", "Target output format")
        .choices(["css", "tailwind", "swiftui", "compose", "qss", "all"])
        .default("all"),
    )
    .requiredOption("--out <dir>", "Output directory for compiled token artifacts")
    .action(
      async (
        id: string,
        cmdOpts: { version?: string; format: TokenExportFormat | "all"; out: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const inspection = await createCoreContext(globals).ds.inspect(id, {
          version: cmdOpts.version,
        });
        const outDir = path.resolve(cmdOpts.out);
        await mkdir(outDir, { recursive: true });

        const formats: TokenExportFormat[] =
          cmdOpts.format === "all"
            ? ["css", "tailwind", "swiftui", "compose", "qss"]
            : [cmdOpts.format];

        const extByFormat: Record<TokenExportFormat, string> = {
          css: "tokens.css",
          tailwind: "tokens.tailwind.css",
          swiftui: "MurasakiTokens.swift",
          compose: "MurasakiTokens.kt",
          qss: "tokens.qss",
        };

        const files: Array<{ format: TokenExportFormat; filePath: string }> = [];
        for (const fmt of formats) {
          const compiled = exportDtcgTokens(inspection.snapshot.tokens, fmt);
          const filePath = path.join(outDir, extByFormat[fmt]);
          await writeFileAtomic(filePath, compiled);
          files.push({ format: fmt, filePath });
        }

        printOutput(
          globals,
          { ok: true, id, version: inspection.version, files },
          files.map((f) => `${f.format}\t${f.filePath}`).join("\n"),
        );
      },
    );
}

function registerProjectCommands(program: Command): void {
  const project = program
    .command("project")
    .description("Manage isolated pure-UI Project sandboxes and DesignSystem version pinning");

  project
    .command("init")
    .description(
      "Create an isolated Project workspace (optionally pinned to a DesignSystem version)",
    )
    .argument("<id>", "Project slug id")
    .requiredOption("--name <name>", "Human-readable Project name")
    .option("--ds <dsId>", "Optional DesignSystem id to bind")
    .option("--ds-version <semver>", "Explicit DesignSystem SemVer version to pin")
    .option("--description <desc>", "Short project description")
    .action(
      async (
        id: string,
        cmdOpts: {
          name: string;
          ds?: string;
          dsVersion?: string;
          description?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const summary = await createCoreContext(globals).project.init({
          id,
          name: cmdOpts.name,
          description: cmdOpts.description,
          ...(cmdOpts.ds ? { designSystemId: cmdOpts.ds } : {}),
          designSystemVersion: cmdOpts.dsVersion,
        });
        const dsLabel =
          summary.designSystems.map((r) => `${r.id}@${r.version}`).join(", ") || "standalone";
        printOutput(
          globals,
          { ok: true, project: summary },
          `Initialized Project "${summary.id}" (${dsLabel}) at ${summary.sandboxPath}`,
        );
      },
    );

  project
    .command("list")
    .description("List registered pure-UI Projects")
    .action(async (_cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const projects = await createCoreContext(globals).project.list();
      const human =
        projects.length === 0
          ? "No Projects registered."
          : projects
              .map((p) => {
                const dsLabel =
                  p.designSystems.map((r) => `${r.id}@${r.version}`).join(",") || "standalone";
                return `${p.id}\t${dsLabel}\t${p.runtime}\t${p.sandboxPath}`;
              })
              .join("\n");
      printOutput(globals, { ok: true, projects }, human);
    });

  project
    .command("inspect")
    .description("Inspect a Project sandbox or Draft view")
    .argument("<id>", "Project id")
    .option("--draft <draftId>", "Inspect inside an active Draft worktree")
    .action(async (id: string, cmdOpts: { draft?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const target = await ctx.draft.resolveTargetDir(id, cmdOpts.draft);
      const inspection = await ctx.project.inspect(id, target.dir);
      const dsLabel =
        inspection.resolvedDesignSystem.upstreams.map((u) => `${u.id}@${u.version}`).join(", ") ||
        "local";
      const human = `Project ${inspection.manifest.id} (${dsLabel}) - ${inspection.pages.length} page(s)`;
      printOutput(globals, { ok: true, ...inspection }, human);
    });

  project
    .command("bind-ds")
    .description("Bind an external DesignSystem package reference to a Project (zero copy)")
    .argument("<id>", "Project id")
    .argument("<dsId>", "DesignSystem id")
    .option("--version <semver>", "Pinned SemVer version (defaults to latest release)")
    .action(async (id: string, dsId: string, cmdOpts: { version?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const res = await createCoreContext(globals).project.bindDesignSystem(
        id,
        dsId,
        cmdOpts.version,
      );
      const list = res.designSystems.map((r) => `${r.id}@${r.version}`).join(", ");
      printOutput(globals, { ok: true, ...res }, `Project ${id} design systems: ${list}`);
    });

  project
    .command("unbind-ds")
    .description("Remove an external DesignSystem package reference from a Project")
    .argument("<id>", "Project id")
    .argument("<dsId>", "DesignSystem id")
    .action(async (id: string, dsId: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const res = await createCoreContext(globals).project.unbindDesignSystem(id, dsId);
      const list = res.designSystems.map((r) => `${r.id}@${r.version}`).join(", ") || "standalone";
      printOutput(globals, { ok: true, ...res }, `Project ${id} design systems: ${list}`);
    });

  project
    .command("upgrade-diff")
    .description("Preview DesignSystem upgrade diff and affected pages without mutating Project")
    .argument("<id>", "Project id")
    .argument("<targetVersion>", "Target DesignSystem SemVer version")
    .action(async (id: string, targetVersion: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const preview = await createCoreContext(globals).project.previewUpgrade(id, targetVersion);
      const human = [
        `Upgrade preview for ${preview.projectId}: ${preview.designSystemId} ${preview.currentVersion} -> ${preview.targetVersion}`,
        `Affected pages: ${preview.affectedPages.length}`,
      ].join("\n");
      printOutput(globals, { ok: true, preview }, human);
    });

  project
    .command("upgrade")
    .description("Atomically upgrade a Project to a released DesignSystem SemVer version")
    .argument("<id>", "Project id")
    .argument("<targetVersion>", "Target DesignSystem SemVer version")
    .action(async (id: string, targetVersion: string, _cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const upgrade = await createCoreContext(globals).project.upgradeDesignSystem(
        id,
        targetVersion,
      );
      printOutput(
        globals,
        { ok: true, upgrade },
        `Upgraded ${upgrade.projectId} (${upgrade.designSystemId}: ${upgrade.fromVersion} -> ${upgrade.toVersion})`,
      );
    });

  project
    .command("export")
    .description("Export pure-UI source, mocks, and HANDOFF.json for production implementation")
    .argument("<id>", "Project id")
    .requiredOption("--out <dir>", "Target export directory")
    .option("--draft <draftId>", "Export from a specific active Draft")
    .action(async (id: string, cmdOpts: { out: string; draft?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const ctx = createCoreContext(globals);
      const target = await ctx.draft.resolveTargetDir(id, cmdOpts.draft);
      const exported = await ctx.project.exportProject(id, cmdOpts.out, {
        sourceDirOverride: target.dir,
      });
      printOutput(
        globals,
        { ok: true, exported },
        `Exported ${exported.exportedFiles.length} file(s) to ${exported.outputDir}`,
      );
    });
}

function resolveAssetTarget(opts: { projectId?: string; dsId?: string }): {
  kind: DraftAssetKind;
  assetId: string;
} {
  if (opts.dsId && opts.projectId) {
    throw new MurasakiError("INVALID_INPUT", "Specify either --project or --ds, not both.");
  }
  if (opts.dsId) {
    return { kind: "design-system", assetId: opts.dsId };
  }
  if (opts.projectId) {
    return { kind: "project", assetId: opts.projectId };
  }
  throw new MurasakiError("INVALID_INPUT", "Specify a Project id or DesignSystem id.");
}

function registerDraftCommands(program: Command): void {
  const draft = program
    .command("draft")
    .description("Manage isolated single-asset Drafts (1 Draft = 1 Commit = 1 Tag)");

  draft
    .command("open")
    .description("Open an isolated Draft for a Project or DesignSystem")
    .requiredOption("--title <title>", "Natural-language Draft title")
    .option("--project <projectId>", "Target Project id")
    .option("--ds <designSystemId>", "Target DesignSystem id")
    .option("--id <draftId>", "Optional explicit Draft slug id")
    .option("--description <desc>", "Draft summary")
    .action(
      async (
        cmdOpts: {
          title: string;
          project?: string;
          ds?: string;
          id?: string;
          description?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const target = resolveAssetTarget({ projectId: cmdOpts.project, dsId: cmdOpts.ds });
        const record = await createCoreContext(globals).draft.openDraft({
          kind: target.kind,
          assetId: target.assetId,
          title: cmdOpts.title,
          id: cmdOpts.id,
          description: cmdOpts.description,
        });
        printOutput(
          globals,
          { ok: true, draft: record },
          `Opened Draft "${record.title}" (${record.id}) at ${record.worktreePath}`,
        );
      },
    );

  draft
    .command("create")
    .description("Create an isolated Draft workspace for a Project")
    .argument("<projectId>", "Project id")
    .argument("<draftId>", "Draft id")
    .requiredOption("--title <title>", "Requirement title")
    .option("--description <desc>", "Requirement summary")
    .action(
      async (
        projectId: string,
        draftId: string,
        cmdOpts: { title: string; description?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const record = await createCoreContext(globals).draft.create(projectId, {
          id: draftId,
          title: cmdOpts.title,
          description: cmdOpts.description,
        });
        printOutput(
          globals,
          { ok: true, draft: record },
          `Created Draft "${record.id}" at ${record.worktreePath}`,
        );
      },
    );

  draft
    .command("list")
    .description("List Drafts for a Project or DesignSystem")
    .argument("[projectId]", "Project id")
    .option("--project <projectId>", "Project id")
    .option("--ds <designSystemId>", "DesignSystem id")
    .option("--all", "Include merged and discarded Drafts", false)
    .action(
      async (
        projectIdArg: string | undefined,
        cmdOpts: { project?: string; ds?: string; all?: boolean },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const target = resolveAssetTarget({
          projectId: cmdOpts.project ?? projectIdArg,
          dsId: cmdOpts.ds,
        });
        const result = await createCoreContext(globals).draft.listDrafts(
          target.kind,
          target.assetId,
          {
            includeClosed: cmdOpts.all,
          },
        );
        const human =
          result.drafts.length === 0
            ? `No drafts found for "${target.assetId}".`
            : result.drafts
                .map(
                  (d) =>
                    `${d.id === result.activeDraftId ? "*" : " "} ${d.id}\t${d.status}\t${d.title}\t${d.worktreePath}`,
                )
                .join("\n");
        printOutput(globals, { ok: true, ...result }, human);
      },
    );

  draft
    .command("switch")
    .description("Set the active Draft for a Project or DesignSystem")
    .argument("<assetOrProjectId>", "Project id (or asset id)")
    .argument("<draftId>", "Draft id")
    .option("--ds", "Target DesignSystem instead of Project", false)
    .action(async (assetId: string, draftId: string, cmdOpts: { ds?: boolean }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const record = await createCoreContext(globals).draft.switchAssetDraft(
        cmdOpts.ds ? "design-system" : "project",
        assetId,
        draftId,
      );
      printOutput(
        globals,
        { ok: true, draft: record },
        `Switched active Draft of "${assetId}" to "${record?.id ?? draftId}"`,
      );
    });

  draft
    .command("discard")
    .description("Cleanly discard a Draft workspace without touching the official version")
    .argument("[projectId]", "Project id")
    .argument("[draftId]", "Draft id")
    .option("--project <projectId>", "Project id")
    .option("--ds <designSystemId>", "DesignSystem id")
    .option("--draft <draftId>", "Draft id")
    .action(
      async (
        projectIdArg: string | undefined,
        draftIdArg: string | undefined,
        cmdOpts: { project?: string; ds?: string; draft?: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const target = resolveAssetTarget({
          projectId: cmdOpts.project ?? projectIdArg,
          dsId: cmdOpts.ds,
        });
        const draftId = cmdOpts.draft ?? draftIdArg;
        if (!draftId) {
          throw new MurasakiError("INVALID_INPUT", "Draft id is required.");
        }
        const record = await createCoreContext(globals).draft.discardDraft({
          kind: target.kind,
          assetId: target.assetId,
          draftId,
        });
        printOutput(
          globals,
          { ok: true, draft: record },
          `Discarded Draft "${record.id}" from "${target.assetId}"`,
        );
      },
    );

  draft
    .command("finalize")
    .description(
      "Finalize an active Draft into the official version (1 Draft = 1 Commit = 1 Tag; pure deterministic)",
    )
    .argument("[projectId]", "Project id")
    .argument("[draftId]", "Draft id")
    .option("--project <projectId>", "Project id")
    .option("--ds <designSystemId>", "DesignSystem id")
    .option("--draft <draftId>", "Draft id")
    .option("--summary <msg>", "Summary message for the commit and version tag")
    .option("--message <msg>", "Alias for --summary")
    .addOption(
      new Option("--bump <level>", "Version bump (patch|minor|major)").choices([
        "patch",
        "minor",
        "major",
      ]),
    )
    .option(
      "--continue",
      "Continue finalizing after resolving conflicts in the Draft worktree",
      false,
    )
    .action(
      async (
        projectIdArg: string | undefined,
        draftIdArg: string | undefined,
        cmdOpts: {
          project?: string;
          ds?: string;
          draft?: string;
          summary?: string;
          message?: string;
          bump?: ReleaseBump;
          continue?: boolean;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const target = resolveAssetTarget({
          projectId: cmdOpts.project ?? projectIdArg,
          dsId: cmdOpts.ds,
        });
        const draftId = cmdOpts.draft ?? draftIdArg;
        if (!draftId) {
          throw new MurasakiError("INVALID_INPUT", "Draft id is required.");
        }
        const result = await createCoreContext(globals).draft.finalizeDraft({
          kind: target.kind,
          assetId: target.assetId,
          draftId,
          summary: cmdOpts.summary ?? cmdOpts.message,
          bump: cmdOpts.bump,
          continueAfterConflict: cmdOpts.continue,
        });
        if (result.status === "conflict") {
          process.exitCode = 1;
          printOutput(
            globals,
            { ok: false, ...result },
            `Conflicts in ${result.worktreePath}: ${result.conflictedFiles.join(", ")}`,
          );
          return;
        }
        printOutput(
          globals,
          { ok: true, ...result },
          `Finalized Draft "${draftId}" into "${target.assetId}" as ${result.versionTag} (${result.mergeCommitSha.slice(0, 7)})`,
        );
      },
    );

  draft
    .command("merge")
    .description("Finalize an active Project Draft into Project main")
    .argument("<projectId>", "Project id")
    .argument("<draftId>", "Draft id")
    .option("--message <msg>", "Acceptance summary message")
    .action(
      async (projectId: string, draftId: string, cmdOpts: { message?: string }, cmd: Command) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const result = await createCoreContext(globals).draft.merge(projectId, draftId, {
          message: cmdOpts.message,
        });
        printOutput(
          globals,
          { ok: true, merge: result },
          `Merged Draft "${draftId}" into Project "${projectId}" (${result.mergeCommitSha.slice(0, 7)})`,
        );
      },
    );
}

function registerGovernanceCommands(program: Command): void {
  const gov = program
    .command("governance")
    .description("Manage Proposals, explicit Promote gate, DDR lifecycle, and Exception Ledger");

  gov
    .command("propose")
    .description("Submit a Proposed governance item without altering accepted norms")
    .argument("<projectId>", "Project id")
    .requiredOption("--kind <kind>", "ddr | component | pattern | exemplar")
    .requiredOption("--scope <scope>", "project | design-system")
    .requiredOption("--title <title>", "Proposal title")
    .requiredOption("--payload <jsonOrFile>", "JSON string or path to JSON payload")
    .option("--draft <draftId>", "Target active Draft")
    .option("--id <id>", "Explicit proposal id")
    .option("--supersedes <ddrId>", "Existing DDR id to mark Superseded upon promotion")
    .action(
      async (
        projectId: string,
        cmdOpts: {
          kind: string;
          scope: string;
          title: string;
          payload: string;
          draft?: string;
          id?: string;
          supersedes?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const payload = await parseJsonOrFile(cmdOpts.payload);
        const proposal = await createCoreContext(globals).governance.propose(projectId, {
          id: cmdOpts.id,
          draftId: cmdOpts.draft,
          kind: GovernanceProposalKindSchema.parse(cmdOpts.kind),
          scope: GovernanceProposalScopeSchema.parse(cmdOpts.scope),
          title: cmdOpts.title,
          supersedesId: cmdOpts.supersedes,
          payload,
        });
        printOutput(
          globals,
          { ok: true, proposal },
          `Submitted Proposed ${proposal.kind} "${proposal.id}" (${proposal.scope})`,
        );
      },
    );

  gov
    .command("proposals")
    .description("List governance proposals for a Project or Draft")
    .argument("<projectId>", "Project id")
    .option("--draft <draftId>", "Draft id")
    .addOption(
      new Option("--status <status>", "Filter by status").choices([
        "Proposed",
        "Accepted",
        "Rejected",
      ]),
    )
    .action(
      async (
        projectId: string,
        cmdOpts: { draft?: string; status?: "Proposed" | "Accepted" | "Rejected" },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const proposals = await createCoreContext(globals).governance.listProposals(projectId, {
          draftId: cmdOpts.draft,
          status: cmdOpts.status,
        });
        const human =
          proposals.length === 0
            ? "No proposals found."
            : proposals
                .map((p) => `${p.id}\t${p.status}\t${p.kind}\t${p.scope}\t${p.title}`)
                .join("\n");
        printOutput(globals, { ok: true, proposals }, human);
      },
    );

  gov
    .command("promote")
    .description(
      "Human-confirmed gate to promote a Proposed item to Accepted DDR or DesignSystem release",
    )
    .argument("<projectId>", "Project id")
    .argument("<proposalId>", "Proposal id")
    .option("--draft <draftId>", "Draft id")
    .addOption(
      new Option("--scope <scope>", "Override target scope").choices(["project", "design-system"]),
    )
    .addOption(
      new Option("--bump <level>", "Upstream DesignSystem SemVer bump").choices([
        "patch",
        "minor",
        "major",
      ]),
    )
    .option("--notes <notes>", "Upstream DesignSystem release notes")
    .action(
      async (
        projectId: string,
        proposalId: string,
        cmdOpts: {
          draft?: string;
          scope?: "project" | "design-system";
          bump?: ReleaseBump;
          notes?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const promotion = await createCoreContext(globals).governance.promote(projectId, {
          proposalId,
          draftId: cmdOpts.draft,
          targetScope: cmdOpts.scope,
          releaseBump: cmdOpts.bump,
          releaseNotes: cmdOpts.notes,
        });
        printOutput(
          globals,
          { ok: true, promotion },
          `Promoted "${promotion.promotedEntityId}" (${promotion.targetScope})`,
        );
      },
    );

  gov
    .command("exception-add")
    .description("Register a controlled page-level Exception in the Exception Ledger")
    .argument("<projectId>", "Project id")
    .requiredOption("--page <page>", "Relative page path (e.g. src/pages/SpecialPage.tsx)")
    .requiredOption("--element <element>", "Element selector or *")
    .requiredOption("--rule <rule>", "Target rule id (e.g. no-raw-color)")
    .addOption(
      new Option("--category <category>", "Exception category")
        .choices(["token-drift", "unregistered-component", "ddr-deviation", "other"])
        .makeOptionMandatory(true),
    )
    .requiredOption("--reason <reason>", "Justification for this controlled exception")
    .option("--approved-by <name>", "Approver identifier")
    .option("--draft <draftId>", "Draft id")
    .action(
      async (
        projectId: string,
        cmdOpts: {
          page: string;
          element: string;
          rule: string;
          category: "token-drift" | "unregistered-component" | "ddr-deviation" | "other";
          reason: string;
          approvedBy?: string;
          draft?: string;
        },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const exception = await createCoreContext(globals).governance.recordException(projectId, {
          draftId: cmdOpts.draft,
          page: cmdOpts.page,
          element: cmdOpts.element,
          targetRule: cmdOpts.rule,
          category: cmdOpts.category,
          reason: cmdOpts.reason,
          approvedBy: cmdOpts.approvedBy,
        });
        printOutput(
          globals,
          { ok: true, exception },
          `Recorded Exception "${exception.id}" on ${exception.page}`,
        );
      },
    );

  gov
    .command("exceptions")
    .description("List Exception Ledger entries and cross-page recurrence upgrade recommendations")
    .argument("<projectId>", "Project id")
    .option("--draft <draftId>", "Draft id")
    .option("--threshold <n>", "Distinct page recurrence threshold", "2")
    .action(
      async (projectId: string, cmdOpts: { draft?: string; threshold: string }, cmd: Command) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const result = await createCoreContext(globals).governance.listExceptions(projectId, {
          draftId: cmdOpts.draft,
          recurrenceThreshold: Number.parseInt(cmdOpts.threshold, 10) || 2,
        });
        const human = [
          `Exceptions: ${result.exceptions.length}`,
          `Upgrade recommendations: ${result.upgradeRecommendations.length}`,
          ...result.upgradeRecommendations.map((r) => `  ! ${r.recommendation}`),
        ].join("\n");
        printOutput(globals, { ok: true, ...result }, human);
      },
    );
}

function registerPreviewCommands(program: Command): void {
  const preview = program
    .command("preview")
    .description("Manage Native ESM preview servers and capture multi-viewport views");

  preview
    .command("start")
    .description("Start a Native ESM preview server on a free port for a Project or Draft")
    .argument("<projectId>", "Project id")
    .option("--draft <draftId>", "Draft id")
    .action(async (projectId: string, cmdOpts: { draft?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const server = await createCoreContext(globals).preview.start({
        projectId,
        draftId: cmdOpts.draft,
      });
      printOutput(
        globals,
        { ok: true, server },
        `Preview server running at ${server.url} (PID ${server.pid})`,
      );
    });

  preview
    .command("stop")
    .description("Stop a running preview server (or all running servers)")
    .argument("[projectId]", "Project id")
    .option("--draft <draftId>", "Draft id")
    .option("--all", "Stop all running preview servers", false)
    .action(
      async (
        projectId: string | undefined,
        cmdOpts: { draft?: string; all?: boolean },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const manager = createCoreContext(globals).preview;
        if (cmdOpts.all) {
          const res = await manager.stopAll();
          printOutput(
            globals,
            { ok: true, ...res },
            `Stopped ${res.stoppedCount} preview server(s)`,
          );
          return;
        }
        if (!projectId) {
          throw new MurasakiError("INVALID_INPUT", "Specify <projectId> or --all.");
        }
        const res = await manager.stop({ projectId, draftId: cmdOpts.draft });
        printOutput(
          globals,
          { ok: true, ...res },
          res.stopped
            ? `Stopped preview server for "${projectId}".`
            : "No matching server running.",
        );
      },
    );

  preview
    .command("status")
    .description("Show managed preview dev server status")
    .action(async (_cmdOpts: unknown, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const servers = await createCoreContext(globals).preview.status();
      const human =
        servers.length === 0
          ? "No preview servers registered."
          : servers
              .map((s) => `${s.key}\t${s.alive ? "alive" : "dead"}\t${s.url}\tPID:${s.pid}`)
              .join("\n");
      printOutput(globals, { ok: true, servers }, human);
    });

  preview
    .command("capture")
    .description("Capture desktop & narrow screenshots and console/runtime errors via Chromium")
    .argument("<projectId>", "Project id")
    .option("--draft <draftId>", "Draft id")
    .option("--route <route>", "Route path to capture", "/")
    .requiredOption("--out <dir>", "Directory to write PNG screenshots")
    .action(
      async (
        projectId: string,
        cmdOpts: { draft?: string; route: string; out: string },
        cmd: Command,
      ) => {
        const globals = cmd.optsWithGlobals<GlobalOptions>();
        const manager = createCoreContext(globals).preview;
        const servers = await manager.status();
        const key = cmdOpts.draft ? `${projectId}::${cmdOpts.draft}` : projectId;
        const running = servers.find((s) => s.key === key && s.alive);
        if (!running) {
          throw new MurasakiError(
            "PREVIEW_NOT_RUNNING",
            `Preview server for "${key}" is not running. Start it with "murasaki preview start" first.`,
          );
        }

        const capture = await capturePreviewRoute({
          baseUrl: running.url,
          route: cmdOpts.route,
          outputDir: path.resolve(cmdOpts.out),
        });
        printOutput(
          globals,
          { ok: true, capture },
          `Captured ${capture.screenshots.length} viewport(s) for ${capture.url} (console errors: ${capture.consoleErrors.length}, page errors: ${capture.pageErrors.length})`,
        );
      },
    );
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name("murasaki")
    .description("Murasaki design engineering workbench CLI")
    .version("0.1.0", "-V, --cli-version", "Output the CLI version")
    .option(
      "--home <dir>",
      "Override Murasaki home directory (default: MURASAKI_HOME or ~/.murasaki)",
    )
    .option("--json", "Output structured JSON", false);

  registerDsCommands(program);
  registerProjectCommands(program);
  registerDraftCommands(program);
  registerGovernanceCommands(program);
  registerPreviewCommands(program);

  program
    .command("audit")
    .description("Run deterministic Baseline Audit and compute DS Delta for a Project or Draft")
    .argument("<projectId>", "Project id")
    .option("--draft <draftId>", "Target active Draft")
    .action(async (projectId: string, cmdOpts: { draft?: string }, cmd: Command) => {
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      const report = await createCoreContext(globals).audit.runAudit(projectId, {
        draftId: cmdOpts.draft,
      });
      if (!report.passed) {
        process.exitCode = 1;
      }
      const human = [
        `Baseline Audit [${report.passed ? "PASS" : "FAIL"}] for ${report.projectId}${report.draftId ? ` (draft: ${report.draftId})` : ""}`,
        `Blocking issues: ${report.blockingIssues.length} | Advisories: ${report.advisories.length} | Exempted: ${report.exemptedIssues.length}`,
        `DS Delta: reusedComponents=[${report.dsDelta.reusedComponents.join(", ")}] addedPages=[${report.dsDelta.addedPages.join(", ")}]`,
      ].join("\n");
      printOutput(globals, { ok: report.passed, report }, human);
    });

  return program;
}

export async function runCli(argv: string[]): Promise<void> {
  const program = createProgram();
  const wantsJson = argv.includes("--json");
  try {
    await program.parseAsync(argv);
  } catch (error) {
    process.exitCode = 1;
    const payload = formatErrorPayload(error);
    if (wantsJson) {
      process.stderr.write(`${JSON.stringify({ ok: false, error: payload }, null, 2)}\n`);
    } else {
      process.stderr.write(`Error [${payload.code}]: ${payload.message}\n`);
    }
  }
}
