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

export class DesignSystemAlreadyExistsError extends MurasakiError {
  constructor(id: string, options?: { inTrash?: boolean }) {
    super(
      "DESIGN_SYSTEM_EXISTS",
      options?.inTrash
        ? `DesignSystem "${id}" is currently in Trash. Restore it or delete it permanently before reusing this id.`
        : `DesignSystem "${id}" already exists in the local registry.`,
      options?.inTrash ? { id, inTrash: true } : { id },
    );
  }
}

export class DesignSystemNotFoundError extends MurasakiError {
  constructor(id: string) {
    super("DESIGN_SYSTEM_NOT_FOUND", `DesignSystem "${id}" was not found in the local registry.`, {
      id,
    });
  }
}

export class DesignSystemValidationError extends MurasakiError {
  readonly issues: ValidationIssue[];

  constructor(id: string, issues: ValidationIssue[]) {
    super(
      "DESIGN_SYSTEM_VALIDATION_FAILED",
      `DesignSystem "${id}" failed contract validation (${issues.length} issue(s)).`,
      { id, issues },
    );
    this.issues = issues;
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

export class InvalidProjectIdError extends MurasakiError {
  constructor(id: string) {
    super(
      "INVALID_PROJECT_ID",
      `Invalid Project id "${id}". Must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].`,
      { id },
    );
  }
}

export class ProjectAlreadyExistsError extends MurasakiError {
  constructor(id: string, options?: { inTrash?: boolean }) {
    super(
      "PROJECT_EXISTS",
      options?.inTrash
        ? `Project "${id}" is currently in Trash. Restore it or delete it permanently before reusing this id.`
        : `Project "${id}" already exists in the local registry.`,
      options?.inTrash ? { id, inTrash: true } : { id },
    );
  }
}

export class ProjectNotFoundError extends MurasakiError {
  constructor(id: string) {
    super("PROJECT_NOT_FOUND", `Project "${id}" was not found in the local registry.`, { id });
  }
}

export class UnreleasedDesignSystemError extends MurasakiError {
  constructor(designSystemId: string) {
    super(
      "UNRELEASED_DESIGN_SYSTEM",
      `DesignSystem "${designSystemId}" has no published SemVer release yet. Release a version before binding a Project.`,
      { designSystemId },
    );
  }
}

export class InvalidDraftIdError extends MurasakiError {
  constructor(id: string) {
    super(
      "INVALID_DRAFT_ID",
      `Invalid Draft id "${id}". Must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].`,
      { id },
    );
  }
}

export class DraftAlreadyExistsError extends MurasakiError {
  constructor(projectId: string, draftId: string) {
    super("DRAFT_EXISTS", `Draft "${draftId}" already exists in Project "${projectId}".`, {
      projectId,
      draftId,
    });
  }
}

export class DraftNotFoundError extends MurasakiError {
  constructor(projectId: string, draftId: string) {
    super("DRAFT_NOT_FOUND", `Draft "${draftId}" was not found in Project "${projectId}".`, {
      projectId,
      draftId,
    });
  }
}

export class DraftMergeConflictError extends MurasakiError {
  constructor(projectId: string, draftId: string, details?: unknown) {
    super(
      "DRAFT_MERGE_CONFLICT",
      `Merging Draft "${draftId}" into "${projectId}" failed due to conflict or error; main line restored cleanly.`,
      details,
    );
  }
}

export class DraftClosedError extends MurasakiError {
  constructor(assetId: string, draftId: string, status: string) {
    super(
      "DRAFT_CLOSED",
      `Draft "${draftId}" in "${assetId}" is already ${status} and cannot be edited or finalized again. Open a new Draft instead.`,
      { assetId, draftId, status },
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
