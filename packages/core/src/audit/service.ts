import { existsSync } from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { DraftService } from "../draft/service.js";
import { readJsonFile } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import type { DesignSystemSnapshot } from "../schemas/design-system.js";
import {
  ExceptionLedgerSchema,
  type ExceptionRecord,
  type GovernanceProposal,
  ProposalsIndexSchema,
} from "../schemas/project.js";
import {
  type AuditIssue,
  analyzeCssFile,
  analyzeTsxFile,
  collectSourceFiles,
  isIssueExempted,
} from "./analyzer.js";

export interface AuditServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  draftService?: DraftService;
}

export interface RunAuditOptions {
  draftId?: string;
  runTypecheck?: boolean;
}

export interface DsDeltaReport {
  reusedComponents: string[];
  reusedPatterns: string[];
  addedPages: string[];
  modifiedPages: string[];
  activeExceptions: ExceptionRecord[];
  pendingProposals: GovernanceProposal[];
}

export interface AuditReport {
  projectId: string;
  draftId: string | null;
  targetDir: string;
  designSystemId: string;
  designSystemVersion: string;
  passed: boolean;
  blockingIssues: AuditIssue[];
  advisories: AuditIssue[];
  exemptedIssues: AuditIssue[];
  dsDelta: DsDeltaReport;
}

async function runOptionalTypecheck(targetDir: string): Promise<AuditIssue[]> {
  const tscBin = path.join(targetDir, "node_modules", ".bin", "tsc");
  const tsconfig = path.join(targetDir, "tsconfig.json");
  if (!existsSync(tscBin) || !existsSync(tsconfig)) {
    return [];
  }

  const res = await execa(tscBin, ["--noEmit"], { cwd: targetDir, reject: false });
  if (res.exitCode === 0) {
    return [];
  }

  return [
    {
      id: "tsconfig.json:1:typecheck",
      file: "tsconfig.json",
      line: 1,
      element: "tsc --noEmit",
      category: "build",
      targetRule: "typecheck",
      message: (res.stdout || res.stderr || "TypeScript typecheck failed").trim(),
      blocking: true,
    },
  ];
}

/**
 * Core deterministic Baseline Audit and structured DS Delta service.
 */
export class AuditService {
  readonly projectService: ProjectService;
  readonly draftService: DraftService;

  constructor(options: AuditServiceOptions = {}) {
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
  }

  async runAudit(projectId: string, options: RunAuditOptions = {}): Promise<AuditReport> {
    const mainProject = await this.projectService.requireProjectEntry(projectId);
    const resolved = await this.draftService.resolveTargetDir(projectId, options.draftId);
    const targetDir = resolved.dir;

    const manifest = await this.projectService.readManifest(targetDir);
    const dsSnapshot = await readJsonFile<DesignSystemSnapshot>(
      path.join(targetDir, "src", "design-system", "snapshot.json"),
    );

    const exceptionsPath = path.join(targetDir, ".palladio", "exceptions.json");
    const exceptions = existsSync(exceptionsPath)
      ? ExceptionLedgerSchema.parse(await readJsonFile(exceptionsPath)).exceptions
      : [];

    const proposalsPath = path.join(targetDir, ".palladio", "proposals.json");
    const allProposals = existsSync(proposalsPath)
      ? ProposalsIndexSchema.parse(await readJsonFile(proposalsPath)).proposals
      : [];
    const pendingProposals = allProposals.filter((p) => p.status === "Proposed");

    const targetFiles = await collectSourceFiles(targetDir, "src");
    const mainFiles =
      targetDir === mainProject.sandboxPath
        ? targetFiles
        : await collectSourceFiles(mainProject.sandboxPath, "src");

    const mainFileMap = new Map(mainFiles.map((f) => [f.relPath, f.content]));
    const addedPages: string[] = [];
    const modifiedPages: string[] = [];
    const reusedComponents = new Set<string>();
    const reusedPatterns = new Set<string>();
    const rawIssues: AuditIssue[] = [];

    if (options.runTypecheck !== false) {
      rawIssues.push(...(await runOptionalTypecheck(targetDir)));
    }

    for (const file of targetFiles) {
      const isGeneratedTokensCss = file.relPath === "src/styles/tokens.css";
      if (file.relPath.endsWith(".css")) {
        if (!isGeneratedTokensCss) {
          rawIssues.push(...analyzeCssFile(file.relPath, file.content));
        }
        continue;
      }

      if (file.relPath.startsWith("src/pages/")) {
        const baselineContent = mainFileMap.get(file.relPath);
        if (baselineContent === undefined) {
          addedPages.push(file.relPath);
        } else if (baselineContent !== file.content) {
          modifiedPages.push(file.relPath);
        }
      }

      const analysis = analyzeTsxFile(file.relPath, file.content, dsSnapshot);
      for (const compId of analysis.usedComponentIds) {
        reusedComponents.add(compId);
      }
      for (const patternId of analysis.usedPatternIds) {
        reusedPatterns.add(patternId);
      }
      rawIssues.push(...analysis.issues);
    }

    const blockingIssues: AuditIssue[] = [];
    const advisories: AuditIssue[] = [];
    const exemptedIssues: AuditIssue[] = [];

    for (const issue of rawIssues) {
      if (!issue.blocking) {
        advisories.push(issue);
      } else if (isIssueExempted(issue, exceptions)) {
        exemptedIssues.push(issue);
      } else {
        blockingIssues.push(issue);
      }
    }

    return {
      projectId,
      draftId: resolved.draft?.id ?? null,
      targetDir,
      designSystemId: manifest.designSystem.id,
      designSystemVersion: manifest.designSystem.version,
      passed: blockingIssues.length === 0,
      blockingIssues,
      advisories,
      exemptedIssues,
      dsDelta: {
        reusedComponents: [...reusedComponents].sort(),
        reusedPatterns: [...reusedPatterns].sort(),
        addedPages: addedPages.sort(),
        modifiedPages: modifiedPages.sort(),
        activeExceptions: exceptions,
        pendingProposals,
      },
    };
  }
}
