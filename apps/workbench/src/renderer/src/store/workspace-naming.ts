/**
 * Derive the instant workspace display name from the first line of the user prompt,
 * truncated to at most 26 characters (F3 file-fact naming baseline).
 */
export function deriveInitialWorkspaceName(prompt: string): string {
  const firstLine = prompt.trim().split(/\r?\n/)[0]?.trim() ?? "";
  const base = firstLine || "新工作区";
  return base.slice(0, 26).trim() || "新工作区";
}

function defaultHexGenerator(): string {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(3);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, "0");
}

/**
 * Allocate an immutable `ws-<6hex>` id that collides with neither active workspaces
 * nor trashed workspaces.
 */
export function allocateWorkspaceId(
  existingIds: Iterable<string>,
  generateHex: () => string = defaultHexGenerator,
): string {
  const taken = new Set(existingIds);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const hex = generateHex()
      .toLowerCase()
      .replace(/[^a-f0-9]/g, "")
      .slice(0, 6)
      .padEnd(6, "0");
    const candidate = `ws-${hex}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("Unable to allocate a unique ws-<6hex> workspace id after 100 attempts.");
}
