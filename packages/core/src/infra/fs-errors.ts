/**
 * Returns true only when an error is a POSIX file-not-found (ENOENT) error.
 * Use this for genuinely optional files so permission errors (EACCES), I/O failures,
 * and JSON/schema parse errors always fail fast instead of being silently swallowed.
 */
export function isEnoentError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
