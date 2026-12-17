import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import { HomeStore } from "../registry/home-store.js";
import type { GeneratedReleaseSummary, ReleaseBumpKind } from "../timeline/summary-generator.js";

export interface RegistryReleaseRecord {
  dsId: string;
  version: string;
  publishedAt: string;
  summary: GeneratedReleaseSummary;
  snapshotDir: string;
}

export interface DsUpdateStatus {
  dsId: string;
  pinnedVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  latestRelease?: RegistryReleaseRecord;
}

export interface DsQueryResultItem {
  kind: "component" | "token" | "motion";
  id: string;
  name: string;
  summary?: string;
  file: string;
  spec?: unknown;
}

const EXCLUDED_SNAPSHOT_ENTRIES = new Set([".git", "node_modules", "dist", ".vite"]);

async function makeTreeReadOnly(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await makeTreeReadOnly(full);
    } else if (entry.isFile()) {
      await chmod(full, 0o444).catch(() => undefined);
    }
  }
}

/**
 * Global immutable SemVer Design System Registry (D4).
 *
 * - No git tags and no `version` field stored inside workspace `ds.json`.
 * - Single source of truth for published versions is `~/.murasaki/registry/design-systems/<dsId>/`.
 * - Monotonically increments from latest published SemVer even if workspace timeline rolls back.
 */
export class DesignSystemRegistryService {
  readonly homeStore: HomeStore;

  constructor(options: { homeDir?: string } = {}) {
    this.homeStore = new HomeStore(options.homeDir);
  }

  async listPublishedVersions(dsId: string): Promise<RegistryReleaseRecord[]> {
    const dsRoot = this.homeStore.getRegistryDesignSystemDir(dsId);
    if (!existsSync(dsRoot)) return [];

    const entries = await readdir(dsRoot, { withFileTypes: true });
    const records: RegistryReleaseRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const valid = semver.valid(entry.name);
      if (!valid) continue;
      const snapshotDir = path.join(dsRoot, entry.name);
      const releaseJsonPath = path.join(snapshotDir, "release.json");
      let publishedAt = new Date(0).toISOString();
      let summary: GeneratedReleaseSummary = {
        recommendedBump: "patch",
        title: `${dsId} ${valid}`,
        breaking: [],
        tokens: [],
        components: [],
        motions: [],
        notes: [],
        source: "deterministic",
      };
      if (existsSync(releaseJsonPath)) {
        try {
          const parsed = JSON.parse(await readFile(releaseJsonPath, "utf8")) as {
            publishedAt?: string;
            summary?: GeneratedReleaseSummary;
          };
          if (parsed.publishedAt) publishedAt = parsed.publishedAt;
          if (parsed.summary) summary = parsed.summary;
        } catch {
          // ignore malformed release metadata
        }
      }
      records.push({
        dsId,
        version: valid,
        publishedAt,
        summary,
        snapshotDir,
      });
    }

    return records.sort((a, b) => semver.rcompare(a.version, b.version));
  }

  async getLatestPublishedVersion(dsId: string): Promise<string | null> {
    const versions = await this.listPublishedVersions(dsId);
    return versions[0]?.version ?? null;
  }

  async computeNextVersion(dsId: string, bump: ReleaseBumpKind): Promise<string> {
    const latest = await this.getLatestPublishedVersion(dsId);
    if (!latest) {
      return bump === "major" ? "1.0.0" : "0.1.0";
    }
    return semver.inc(latest, bump) ?? "0.1.0";
  }

  async publish(input: {
    dsId: string;
    sourceDir: string;
    bump: ReleaseBumpKind;
    summary?: GeneratedReleaseSummary;
  }): Promise<RegistryReleaseRecord> {
    const nextVersion = await this.computeNextVersion(input.dsId, input.bump);
    const destDir = this.homeStore.getRegistryDesignSystemVersionDir(input.dsId, nextVersion);
    const tmpDir = `${destDir}.tmp-${process.pid}-${Date.now()}`;
    const publishedAt = new Date().toISOString();
    const summary: GeneratedReleaseSummary = input.summary ?? {
      recommendedBump: input.bump,
      title: `${input.dsId} v${nextVersion}`,
      breaking: [],
      tokens: [],
      components: [],
      motions: [],
      notes: [],
      source: "deterministic",
    };

    await rm(tmpDir, { recursive: true, force: true });
    await mkdir(tmpDir, { recursive: true });
    try {
      const items = await readdir(input.sourceDir);
      for (const item of items) {
        if (EXCLUDED_SNAPSHOT_ENTRIES.has(item)) continue;
        await cp(path.join(input.sourceDir, item), path.join(tmpDir, item), { recursive: true });
      }
      await writeFile(
        path.join(tmpDir, "release.json"),
        JSON.stringify({ dsId: input.dsId, version: nextVersion, publishedAt, summary }, null, 2),
        "utf8",
      );
      await makeTreeReadOnly(tmpDir);
      await mkdir(path.dirname(destDir), { recursive: true });
      const { rename } = await import("node:fs/promises");
      await rename(tmpDir, destDir);

      return {
        dsId: input.dsId,
        version: nextVersion,
        publishedAt,
        summary,
        snapshotDir: destDir,
      };
    } catch (error) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Quietly check whether a newer published SemVer exists for a pinned dependency.
   * Never pushes notifications or auto-upgrades consuming workspaces.
   */
  async checkUpdateStatus(dsId: string, pinnedVersion: string): Promise<DsUpdateStatus> {
    const versions = await this.listPublishedVersions(dsId);
    const latest = versions[0];
    const hasUpdate =
      latest !== undefined &&
      semver.valid(pinnedVersion) !== null &&
      semver.gt(latest.version, pinnedVersion);
    return {
      dsId,
      pinnedVersion,
      latestVersion: latest?.version ?? null,
      hasUpdate,
      ...(latest ? { latestRelease: latest } : {}),
    };
  }

  /**
   * Query components (`components/<slug>/spec.json` or legacy `components/*.component.json`),
   * tokens, and motions inside a Design System directory for `murasaki_ds_query`.
   */
  async queryDesignSystem(input: {
    dsDir: string;
    query?: string;
    componentSlug?: string;
  }): Promise<DsQueryResultItem[]> {
    const results: DsQueryResultItem[] = [];
    const q = input.query?.trim().toLowerCase() ?? "";
    const slugFilter = input.componentSlug?.trim().toLowerCase() ?? "";

    const compRoot = path.join(input.dsDir, "components");
    if (existsSync(compRoot)) {
      const entries = await readdir(compRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const specPath = path.join(compRoot, entry.name, "spec.json");
          if (existsSync(specPath)) {
            const raw = JSON.parse(await readFile(specPath, "utf8")) as Record<string, unknown>;
            const id = String(raw.id ?? entry.name);
            const name = String(raw.name ?? entry.name);
            const summary = String(raw.whenToUse ?? raw.description ?? "");
            results.push({
              kind: "component",
              id,
              name,
              summary: summary || undefined,
              file: `components/${entry.name}/spec.json`,
              spec: raw,
            });
          }
        } else if (entry.isFile() && entry.name.endsWith(".component.json")) {
          const full = path.join(compRoot, entry.name);
          const raw = JSON.parse(await readFile(full, "utf8")) as Record<string, unknown>;
          const id = String(raw.id ?? entry.name.replace(/\.component\.json$/, ""));
          const name = String(raw.name ?? id);
          const summary = String(raw.whenToUse ?? raw.description ?? "");
          results.push({
            kind: "component",
            id,
            name,
            summary: summary || undefined,
            file: `components/${entry.name}`,
            spec: raw,
          });
        }
      }
    }

    const motionsPath = path.join(input.dsDir, "motions", "index.json");
    if (existsSync(motionsPath)) {
      try {
        const raw = JSON.parse(await readFile(motionsPath, "utf8")) as {
          motions?: Array<Record<string, unknown>>;
        };
        for (const m of raw.motions ?? []) {
          results.push({
            kind: "motion",
            id: String(m.id ?? ""),
            name: String(m.name ?? m.id ?? ""),
            summary: String(m.description ?? m.usage ?? "") || undefined,
            file: "motions/index.json",
            spec: m,
          });
        }
      } catch {
        // ignore
      }
    }

    return results.filter((item) => {
      if (slugFilter && item.id.toLowerCase() !== slugFilter) return false;
      if (!q) return true;
      const haystack =
        `${item.id} ${item.name} ${item.summary ?? ""} ${JSON.stringify(item.spec ?? "")}`.toLowerCase();
      return haystack.includes(q);
    });
  }
}
