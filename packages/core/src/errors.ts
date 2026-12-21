export interface ValidationIssue {
  layer: string;
  path: string;
  message: string;
}

export class MurasakiError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = details;
  }
}

export class InvalidDesignSystemIdError extends MurasakiError {
  constructor(id: string) {
    super(
      "INVALID_DESIGN_SYSTEM_ID",
      `Invalid DesignSystem id "${id}". Must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].`,
      { id },
    );
  }
}

export class DesignSystemNotFoundError extends MurasakiError {
  constructor(id: string) {
    super(
      "DESIGN_SYSTEM_NOT_FOUND",
      `DesignSystem "${id}" was not found in the global registry or workspace.`,
      { id },
    );
  }
}

export class DesignSystemValidationError extends MurasakiError {
  readonly issues: ValidationIssue[];
  readonly rootDir?: string;

  constructor(id: string, issues: ValidationIssue[], rootDir?: string) {
    super(
      "DESIGN_SYSTEM_VALIDATION_FAILED",
      `DesignSystem "${id}" failed contract validation (${issues.length} issue(s)).`,
      rootDir ? { id, issues, rootDir } : { id, issues },
    );
    this.issues = issues;
    this.rootDir = rootDir;
  }
}

export class InvalidVersionError extends MurasakiError {
  constructor(message: string, details?: unknown) {
    super("INVALID_VERSION", message, details);
  }
}

export class VersionNotFoundError extends MurasakiError {
  constructor(id: string, version: string) {
    super("VERSION_NOT_FOUND", `Version "${version}" was not found for DesignSystem "${id}".`, {
      id,
      version,
    });
  }
}

export class NothingToReleaseError extends MurasakiError {
  constructor(id: string, currentVersion: string) {
    super(
      "NOTHING_TO_RELEASE",
      `DesignSystem "${id}" has no changes since release "${currentVersion}".`,
      { id, currentVersion },
    );
  }
}

export class GitSandboxError extends MurasakiError {
  constructor(message: string, details?: unknown) {
    super("GIT_SANDBOX_ERROR", message, details);
  }
}

export class InvalidWorkspaceIdError extends MurasakiError {
  constructor(id: string) {
    super(
      "INVALID_WORKSPACE_ID",
      `Invalid Workspace id "${id}". Must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].`,
      { id },
    );
  }
}

export class WorkspaceAlreadyExistsError extends MurasakiError {
  constructor(id: string, options?: { inTrash?: boolean }) {
    super(
      "WORKSPACE_EXISTS",
      options?.inTrash
        ? `Workspace "${id}" is currently in Trash. Restore it or delete it permanently before reusing this id.`
        : `Workspace "${id}" already exists.`,
      options?.inTrash ? { id, inTrash: true } : { id },
    );
  }
}

export class WorkspaceNotFoundError extends MurasakiError {
  constructor(id: string) {
    super("WORKSPACE_NOT_FOUND", `Workspace "${id}" was not found.`, { id });
  }
}

export class UnreleasedDesignSystemError extends MurasakiError {
  constructor(designSystemId: string) {
    super(
      "UNRELEASED_DESIGN_SYSTEM",
      `DesignSystem "${designSystemId}" has no published SemVer release yet. Release a version before binding it.`,
      { designSystemId },
    );
  }
}

export class NothingToCommitError extends MurasakiError {
  constructor(workspaceId: string) {
    super("NOTHING_TO_COMMIT", `Workspace "${workspaceId}" has no uncommitted changes to commit.`, {
      workspaceId,
    });
  }
}

export class TurnBusyError extends MurasakiError {
  constructor(workspaceId: string) {
    super(
      "TURN_BUSY",
      `Cannot restore timeline snapshot for "${workspaceId}" while an Agent turn is running.`,
      { workspaceId },
    );
  }
}

export class GovernanceError extends MurasakiError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, details);
  }
}

export class SandboxBoundaryError extends MurasakiError {
  constructor(message: string, details?: unknown) {
    super("SANDBOX_BOUNDARY_VIOLATION", message, details);
  }
}

export class RuntimeServerError extends MurasakiError {
  constructor(message: string, details?: unknown) {
    super("RUNTIME_SERVER_ERROR", message, details);
  }
}
