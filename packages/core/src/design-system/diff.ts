import { type DesignSystemSnapshot, flattenDtcgTokens } from "../schemas/design-system.js";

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
  fromVersion: string;
  toVersion: string;
  foundationChanged: boolean;
  tokens: NamedEntityDiff;
  components: NamedEntityDiff;
  patterns: NamedEntityDiff;
  exemplars: NamedEntityDiff;
  motions: NamedEntityDiff;
  ddrs: DdrDiff;
}

function stableEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffById<T extends { id: string }>(fromList: T[], toList: T[]): NamedEntityDiff {
  const fromMap = new Map(fromList.map((item) => [item.id, item]));
  const toMap = new Map(toList.map((item) => [item.id, item]));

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

/**
 * Compute a structured semantic diff between two immutable DesignSystem snapshots.
 */
export function diffDesignSystemSnapshots(
  fromVersion: string,
  fromSnapshot: DesignSystemSnapshot,
  toVersion: string,
  toSnapshot: DesignSystemSnapshot,
): DesignSystemDiff {
  return {
    fromVersion,
    toVersion,
    foundationChanged: !stableEquals(fromSnapshot.foundation, toSnapshot.foundation),
    tokens: diffTokens(fromSnapshot.tokens, toSnapshot.tokens),
    components: diffById(fromSnapshot.components, toSnapshot.components),
    patterns: diffById(fromSnapshot.patterns, toSnapshot.patterns),
    exemplars: diffById(fromSnapshot.exemplars, toSnapshot.exemplars),
    motions: diffById(fromSnapshot.motions ?? [], toSnapshot.motions ?? []),
    ddrs: diffDdrs(fromSnapshot.ddrs, toSnapshot.ddrs),
  };
}
