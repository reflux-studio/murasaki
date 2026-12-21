import { type DesignSystemSnapshot, flattenDtcgTokens } from "../schemas/design-system.js";

export type ReleaseBumpKind = "patch" | "minor" | "major";

export interface NamedEntityDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface DdrDiff {
  added: string[];
  removed: string[];
  statusChanged: Array<{ id: string; from: string; to: string }>;
  changed: string[];
}

export interface DesignSystemDiff {
  foundationChanged: boolean;
  tokens: NamedEntityDiff;
  assets: NamedEntityDiff;
  ddrs: DdrDiff;
  recommendedBump: ReleaseBumpKind;
}

function stableEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffTokens(
  fromTokens: DesignSystemSnapshot["tokens"],
  toTokens: DesignSystemSnapshot["tokens"],
): NamedEntityDiff {
  const fromFlat = flattenDtcgTokens(fromTokens);
  const toFlat = flattenDtcgTokens(toTokens);

  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];

  for (const [tokenPath, toLeaf] of toFlat.entries()) {
    const fromLeaf = fromFlat.get(tokenPath);
    if (!fromLeaf) {
      added.push(tokenPath);
    } else if (!stableEquals(fromLeaf, toLeaf)) {
      changed.push(tokenPath);
    }
  }

  for (const tokenPath of fromFlat.keys()) {
    if (!toFlat.has(tokenPath)) {
      removed.push(tokenPath);
    }
  }

  return {
    added: added.sort(),
    removed: removed.sort(),
    changed: changed.sort(),
  };
}

function diffAssets(
  fromAssets: DesignSystemSnapshot["assets"],
  toAssets: DesignSystemSnapshot["assets"],
): NamedEntityDiff {
  const key = (a: { collectionId: string; id: string }) => `${a.collectionId}:${a.id}`;
  const fromMap = new Map(fromAssets.map((item) => [key(item), item]));
  const toMap = new Map(toAssets.map((item) => [key(item), item]));

  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];

  for (const [id, toItem] of toMap.entries()) {
    const fromItem = fromMap.get(id);
    if (!fromItem) {
      added.push(id);
    } else if (!stableEquals(fromItem, toItem)) {
      changed.push(id);
    }
  }

  for (const id of fromMap.keys()) {
    if (!toMap.has(id)) {
      removed.push(id);
    }
  }

  return {
    added: added.sort(),
    removed: removed.sort(),
    changed: changed.sort(),
  };
}

function diffDdrs(
  fromDdrs: DesignSystemSnapshot["ddrs"],
  toDdrs: DesignSystemSnapshot["ddrs"],
): DdrDiff {
  const fromMap = new Map(fromDdrs.map((item) => [item.id, item]));
  const toMap = new Map(toDdrs.map((item) => [item.id, item]));

  const added: string[] = [];
  const removed: string[] = [];
  const statusChanged: Array<{ id: string; from: string; to: string }> = [];
  const changed: string[] = [];

  for (const [id, toDdr] of toMap.entries()) {
    const fromDdr = fromMap.get(id);
    if (!fromDdr) {
      added.push(id);
      continue;
    }
    if (fromDdr.status !== toDdr.status) {
      statusChanged.push({ id, from: fromDdr.status, to: toDdr.status });
    } else if (!stableEquals(fromDdr, toDdr)) {
      changed.push(id);
    }
  }

  for (const id of fromMap.keys()) {
    if (!toMap.has(id)) {
      removed.push(id);
    }
  }

  return {
    added: added.sort(),
    removed: removed.sort(),
    statusChanged: statusChanged.sort((a, b) => a.id.localeCompare(b.id)),
    changed: changed.sort(),
  };
}

function computeRecommendedBump(
  fromSnapshot: DesignSystemSnapshot | null,
  tokens: NamedEntityDiff,
  assets: NamedEntityDiff,
): ReleaseBumpKind {
  if (fromSnapshot === null) {
    return "minor";
  }
  if (tokens.removed.length > 0 || assets.removed.length > 0) {
    return "major";
  }
  if (tokens.added.length > 0 || assets.added.length > 0) {
    return "minor";
  }
  return "patch";
}

/**
 * Compute a structured semantic diff between two immutable DesignSystem snapshots.
 * Supports the first-release baseline via `fromSnapshot === null`.
 */
export function diffDesignSystemSnapshots(
  fromSnapshot: DesignSystemSnapshot | null,
  toSnapshot: DesignSystemSnapshot,
): DesignSystemDiff {
  const emptyTokens: DesignSystemSnapshot["tokens"] = {};
  const emptyAssets: DesignSystemSnapshot["assets"] = [];
  const emptyDdrs: DesignSystemSnapshot["ddrs"] = [];

  const tokens = diffTokens(fromSnapshot?.tokens ?? emptyTokens, toSnapshot.tokens ?? emptyTokens);
  const assets = diffAssets(fromSnapshot?.assets ?? emptyAssets, toSnapshot.assets ?? emptyAssets);
  const ddrs = diffDdrs(fromSnapshot?.ddrs ?? emptyDdrs, toSnapshot.ddrs ?? emptyDdrs);
  const foundationChanged = fromSnapshot
    ? !stableEquals(fromSnapshot.foundation, toSnapshot.foundation)
    : true;

  return {
    foundationChanged,
    tokens,
    assets,
    ddrs,
    recommendedBump: computeRecommendedBump(fromSnapshot, tokens, assets),
  };
}
