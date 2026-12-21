import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  MurasakiStateDb,
  makeTreeWritableRecursive,
  migrateMurasakiHome,
  PreviewRuntimeManager,
  resolveChromiumExecutablePath,
  validateDesignSystemDir,
  WorkspaceService,
} from "../src/index.js";

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-home-migrator-"));
  tempHomes.push(dir);
  return dir;
}

async function writeJsonFile(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeTextFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

function runGit(args: string[], cwd?: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Murasaki",
      GIT_AUTHOR_EMAIL: "studio@murasaki.local",
      GIT_COMMITTER_NAME: "Murasaki",
      GIT_COMMITTER_EMAIL: "studio@murasaki.local",
    },
  });
}

function initBareExternalRepo(
  gitDir: string,
  workTree: string,
  message: string,
  tag?: string,
): void {
  runGit(["init", "--bare", "-b", "main", gitDir]);
  runGit(["--git-dir", gitDir, "config", "user.name", "Murasaki"]);
  runGit(["--git-dir", gitDir, "config", "user.email", "studio@murasaki.local"]);
  runGit(["--git-dir", gitDir, "--work-tree", workTree, "add", "-A"], workTree);
  runGit(["--git-dir", gitDir, "--work-tree", workTree, "commit", "-m", message], workTree);
  if (tag) {
    runGit(["--git-dir", gitDir, "tag", "-a", tag, "-m", `Release ${tag}`]);
  }
}

function initEmbeddedRepo(workTree: string, message: string): void {
  runGit(["init", "-b", "main"], workTree);
  runGit(["config", "user.name", "Murasaki"], workTree);
  runGit(["config", "user.email", "studio@murasaki.local"], workTree);
  runGit(["add", "-A"], workTree);
  runGit(["commit", "-m", message], workTree);
}

async function makeStoreFilesReadOnly(root: string): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await makeStoreFilesReadOnly(full);
    } else if (entry.isFile()) {
      await chmod(full, 0o444);
    }
  }
}

const DS_TOKENS = {
  primitive: {
    color: {
      ink: { $type: "color", $value: "#111827" },
      paper: { $type: "color", $value: "#f8f5ef" },
    },
    space: {
      2: { $type: "dimension", $value: "8px" },
      4: { $type: "dimension", $value: "16px" },
    },
  },
  semantic: {
    accent: { $type: "color", $value: "{primitive.color.ink}" },
    surface: { $type: "color", $value: "{primitive.color.paper}" },
  },
};

const DS_FOUNDATION = {
  principles: ["Clear typography and paper-like surfaces"],
  productGoals: ["Deliver reliable design tooling"],
  toneOfVoice: "Direct and calm",
  layoutFramework: {
    shell: "sidebar-plus-topbar",
    gridColumns: 12,
    density: "comfortable",
    headerPattern: "sticky-page-header",
  },
};

const DS_PERCEPTUAL = {
  motionFeel: "Crisp paper ink motion",
  motionSpec: {
    easings: [{ name: "Studio Ease", value: "cubic-bezier(0.22, 1, 0.36, 1)", usage: "Default" }],
    durations: [{ name: "Fast", ms: 160, usage: "Hover" }],
    patterns: [
      {
        name: "Press Rise",
        kind: "rise",
        property: "transform",
        usage: "Button press",
        specimen: {
          file: "code/react/specimens/ButtonSpecimen.tsx",
          export: "ButtonSpecimen",
        },
      },
    ],
  },
};

const SPECIMEN_SOURCE = [
  'import "../../../assets/styles/base.css";',
  'import { specimenPadding } from "../../vendor/items/tokens.js";',
  "",
  "export function ButtonSpecimen() {",
  "  return (",
  '    <button type="button" data-testid="affectui-specimen" style={{ padding: specimenPadding }}>',
  "      affectUI Specimen Ready",
  "    </button>",
  "  );",
  "}",
  "",
].join("\n");

const LEGACY_DS_MANIFEST_BASE = {
  schemaVersion: "1",
  id: "ds-a8dc16",
  name: "affectUI",
  description: "Paper ink design system",
  createdAt: "2026-01-02T03:04:05.000Z",
  currentVersion: "0.1.0",
  releases: [
    {
      version: "0.1.0",
      tag: "v0.1.0",
      releasedAt: "2026-02-03T04:05:06.000Z",
      notes: "Initial affectUI release",
    },
  ],
};

const DS_COMPONENT = {
  id: "button",
  name: "Button",
  description: "Primary action button",
  sourceFile: "code/react/Button.tsx",
  specimen: {
    file: "code/react/specimens/ButtonSpecimen.tsx",
    export: "ButtonSpecimen",
  },
  props: [],
  usage: {
    whenToUse: ["Primary actions"],
    whenNotToUse: [],
    instead: [],
  },
  motion: [],
  responsive: [],
  keyboard: [],
  a11y: [],
  related: [],
};

async function writeDesignSystemContent(dsRoot: string): Promise<void> {
  await writeJsonFile(path.join(dsRoot, "tokens", "tokens.dtcg.json"), DS_TOKENS);
  await writeJsonFile(path.join(dsRoot, "foundation", "foundation.json"), DS_FOUNDATION);
  await writeJsonFile(path.join(dsRoot, "foundation", "perceptual.json"), DS_PERCEPTUAL);
  await writeJsonFile(path.join(dsRoot, "components", "button.component.json"), DS_COMPONENT);
  await writeTextFile(
    path.join(dsRoot, "code", "react", "Button.tsx"),
    'export function Button() {\n  return <button type="button">Button</button>;\n}\n',
  );
  await writeTextFile(
    path.join(dsRoot, "code", "react", "specimens", "ButtonSpecimen.tsx"),
    SPECIMEN_SOURCE,
  );
  await writeTextFile(
    path.join(dsRoot, "code", "vendor", "items", "tokens.js"),
    'export const specimenPadding = "10px 14px";\n',
  );
  await writeTextFile(
    path.join(dsRoot, "assets", "styles", "base.css"),
    ".affectui-base { color: #1f2937; }\n",
  );
}

async function writeWorkspaceFiles(
  workspaceDir: string,
  manifest: Record<string, unknown>,
  canvas: Record<string, unknown>,
): Promise<void> {
  await writeJsonFile(path.join(workspaceDir, "workspace.json"), manifest);
  await writeJsonFile(path.join(workspaceDir, "canvas.json"), canvas);
  await writeJsonFile(path.join(workspaceDir, "flows.json"), { schemaVersion: "1", flows: [] });
  await writeJsonFile(path.join(workspaceDir, "package.json"), {
    name: `murasaki-workspace-${String(manifest.id)}`,
    version: "0.1.0",
    private: true,
    type: "module",
    murasaki: { runtime: "murasaki-ui-sdk", zeroNodeModules: true },
  });
  await writeJsonFile(path.join(workspaceDir, "tsconfig.json"), {
    compilerOptions: { target: "ES2022", noEmit: true },
    include: ["apps", "packages", "design-systems"],
  });
}

const BLANK_CANVAS = {
  schemaVersion: "1",
  pages: [],
  groups: {},
  frames: {},
  edges: [],
  notes: {},
};

async function createLegacyHomeFixture(homeDir: string): Promise<void> {
  // 1. Legacy read-only store snapshot with murasaki.ds.json and .murasaki-store-ready.
  const storeDsRoot = path.join(homeDir, "store", "ds", "ds-a8dc16@0.1.0");
  await writeDesignSystemContent(storeDsRoot);
  await writeFile(
    path.join(storeDsRoot, "murasaki.ds.json"),
    `${JSON.stringify(LEGACY_DS_MANIFEST_BASE, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    path.join(storeDsRoot, ".murasaki-store-ready"),
    `${JSON.stringify({ id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0", materializedAt: "2026-02-03T04:05:06.000Z" })}\n`,
    "utf8",
  );
  await makeStoreFilesReadOnly(storeDsRoot);

  // 2. Top-level legacy DesignSystem workspace with .agents/AGENTS.md and external git tag.
  const legacyDsDir = path.join(homeDir, "design-systems", "ds-a8dc16");
  await writeDesignSystemContent(legacyDsDir);
  await writeJsonFile(path.join(legacyDsDir, "ds.json"), LEGACY_DS_MANIFEST_BASE);
  await writeTextFile(
    path.join(legacyDsDir, ".agents", "skills", "example", "SKILL.md"),
    "# Example Skill\n",
  );
  await writeTextFile(path.join(legacyDsDir, "AGENTS.md"), "# affectUI Agents\n");
  initBareExternalRepo(
    path.join(homeDir, "git-stores", "design-system-ds-a8dc16.git"),
    legacyDsDir,
    "milestone: initial design system workspace",
    "v0.1.0",
  );
  await writeTextFile(path.join(legacyDsDir, "README.md"), "# affectUI\nUpdated after release.\n");
  runGit(
    [
      "--git-dir",
      path.join(homeDir, "git-stores", "design-system-ds-a8dc16.git"),
      "--work-tree",
      legacyDsDir,
      "add",
      "-A",
    ],
    legacyDsDir,
  );
  runGit(
    [
      "--git-dir",
      path.join(homeDir, "git-stores", "design-system-ds-a8dc16.git"),
      "--work-tree",
      legacyDsDir,
      "commit",
      "-m",
      "docs: update readme",
    ],
    legacyDsDir,
  );

  // 3. Active workspaces p-c9a1c1 (legacy tag ref) and p-32b053 (legacy local DS).
  const pC9a1c1Dir = path.join(homeDir, "workspaces", "p-c9a1c1");
  await writeWorkspaceFiles(
    pC9a1c1Dir,
    {
      schemaVersion: "1",
      id: "p-c9a1c1",
      name: "Campaign Site",
      description: "Marketing site using affectUI",
      createdAt: "2026-01-01T00:00:00.000Z",
      runtime: "murasaki-ui-sdk",
      apps: [
        {
          id: "main",
          name: "Main Site",
          targets: ["web-desktop"],
          designSystems: ["ds-a8dc16"],
        },
      ],
      designSystems: [{ id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0" }],
    },
    {
      schemaVersion: "1",
      activePage: "overview",
      pages: [{ id: "overview", name: "概览", appId: "main" }],
      groups: {},
      frames: {
        home: {
          page: "overview",
          appId: "main",
          title: "Home",
          file: "apps/main/src/pages/HomePage.tsx",
          export: "HomePage",
          x: 0,
          y: 0,
          w: 1440,
          h: 900,
        },
      },
      edges: [],
      notes: {},
    },
  );
  await writeTextFile(
    path.join(pC9a1c1Dir, "apps", "main", "src", "pages", "HomePage.tsx"),
    'export function HomePage() { return <main data-testid="campaign-home">Campaign</main>; }\n',
  );
  initBareExternalRepo(
    path.join(homeDir, "git-stores", "project-p-c9a1c1.git"),
    pC9a1c1Dir,
    "milestone: initial campaign workspace",
  );

  const p32b053Dir = path.join(homeDir, "workspaces", "p-32b053");
  await writeWorkspaceFiles(
    p32b053Dir,
    {
      schemaVersion: "1",
      id: "p-32b053",
      name: "Paper Ink Studio",
      description: "Legacy local design system workspace",
      createdAt: "2026-01-04T00:00:00.000Z",
      runtime: "murasaki-ui-sdk",
      apps: [
        {
          id: "main",
          name: "Main App",
          targets: ["web-desktop"],
          designSystems: ["local", "ds-a8dc16"],
        },
      ],
      designSystems: [{ id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0" }],
    },
    BLANK_CANVAS,
  );
  await writeTextFile(
    path.join(p32b053Dir, "apps", "main", "src", "components", "Button.tsx"),
    'export function Button() { return <button type="button">Button</button>; }\n',
  );
  await writeTextFile(
    path.join(p32b053Dir, "apps", "main", "src", "styles.css"),
    ".paper-ink-specimen { color: #1f2937; }\n",
  );
  const localDsDir = path.join(p32b053Dir, "design-systems", "local");
  await writeJsonFile(path.join(localDsDir, "manifest.json"), {
    name: "Paper Ink",
    description: "Local paper-ink design system",
    createdAt: "2026-01-05T00:00:00.000Z",
  });
  await writeJsonFile(path.join(localDsDir, "tokens", "tokens.dtcg.json"), DS_TOKENS);
  await writeJsonFile(path.join(localDsDir, "foundation", "perceptual.json"), {
    motionFeel: "Paper ink glide",
    motionSpec: {
      easings: [{ name: "Ink", value: "cubic-bezier(0.22, 1, 0.36, 1)", usage: "Default" }],
      durations: [{ name: "Quick", ms: 140, usage: "Hover" }],
      patterns: [
        {
          name: "Paper Ink",
          kind: "glide",
          property: "transform",
          usage: "Specimen",
          specimen: {
            file: "specimens/PaperInkSpecimens.tsx",
            export: "PaperInkSpecimens",
          },
        },
      ],
    },
  });
  const componentNames = ["Button", "Input", "Select", "Card", "Badge", "Dialog"];
  for (const [index, componentName] of componentNames.entries()) {
    const componentId = componentName.toLowerCase();
    await writeJsonFile(path.join(localDsDir, "components", `${componentId}.component.json`), {
      id: componentId,
      name: componentName,
      description: `${componentName} component in Paper Ink`,
      sourceFile: `src/components/${componentName}.tsx`,
      specimen: {
        file: "design-system/specimens/PaperInkSpecimens.tsx",
        export: "PaperInkSpecimens",
      },
      props: [],
      usage: {
        whenToUse: [`Use ${componentName} for paper-ink surfaces`],
        whenNotToUse: [],
        instead: [],
      },
      motion: [],
      responsive: [],
      keyboard: [],
      a11y: [],
      related: [],
      order: index,
    });
    await writeTextFile(
      path.join(p32b053Dir, "apps", "main", "src", "components", `${componentName}.tsx`),
      `export function ${componentName}() { return <div>${componentName}</div>; }\n`,
    );
  }
  await writeTextFile(
    path.join(localDsDir, "specimens", "PaperInkSpecimens.tsx"),
    [
      'import { Button } from "../../src/components/Button";',
      'import "../../src/styles.css";',
      "",
      "export function PaperInkSpecimens() {",
      "  return (",
      "    <div",
      '      data-testid="paper-ink-specimen"',
      '      className="paper-ink-specimen"',
      '      style={{ padding: "8px 12px" }}',
      "    >",
      "      <Button />",
      "      Paper Ink Specimen Ready",
      "    </div>",
      "  );",
      "}",
      "",
    ].join("\n"),
  );
  await writeJsonFile(path.join(localDsDir, "motions", "index.json"), {
    motions: [
      {
        id: "paper-ink",
        name: "Paper Ink",
        description: "Paper ink transition",
        file: "styles/paper-ink.css",
        duration: "180ms",
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        reducedMotion: "fade",
        props: [],
        related: [],
      },
    ],
  });
  await writeTextFile(
    path.join(localDsDir, "styles", "paper-ink.css"),
    ".paper-ink { transition: all 180ms ease-out; }\n",
  );

  // Minimal extra active workspaces referenced by legacy SQLite rows.
  for (const [id, name] of [
    ["event-poster-demo", "Event Poster Demo"],
    ["saas-app-demo", "SaaS App Demo"],
  ] as const) {
    await writeWorkspaceFiles(
      path.join(homeDir, "workspaces", id),
      {
        schemaVersion: "1",
        id,
        name,
        description: `${name} workspace`,
        createdAt: "2026-01-06T00:00:00.000Z",
        runtime: "murasaki-ui-sdk",
        apps: [],
        designSystems: [{ id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0" }],
      },
      BLANK_CANVAS,
    );
  }

  // 4. Legacy trashed project under .trash/projects with main/, embedded .git and old filenames.
  const trashedRoot = path.join(homeDir, ".trash", "projects", "p-29d263");
  await writeJsonFile(path.join(trashedRoot, ".trashed.json"), {
    trashedAt: "2026-02-10T03:04:05.000Z",
  });
  await writeTextFile(path.join(trashedRoot, "AGENTS.md"), "# Trashed Legacy Agents\n");
  await symlink("AGENTS.md", path.join(trashedRoot, ".agents"));
  const trashedMain = path.join(trashedRoot, "main");
  await writeJsonFile(path.join(trashedMain, "murasaki.project.json"), {
    schemaVersion: "1",
    id: "p-29d263",
    name: "Trashed Event Poster",
    description: "Legacy trashed project",
    createdAt: "2026-01-15T00:00:00.000Z",
    runtime: "murasaki-ui-sdk",
    designSystems: [{ id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0" }],
    designSystem: { id: "ds-a8dc16", version: "0.1.0", tag: "v0.1.0" },
    activeDraft: null,
  });
  await writeJsonFile(path.join(trashedMain, "murasaki.canvas.json"), {
    schemaVersion: "1",
    activePage: "overview",
    pages: [{ id: "overview", name: "Overview" }],
    groups: {},
    frames: {
      poster: {
        page: "overview",
        title: "Poster",
        file: "src/pages/HomePage.tsx",
        x: 0,
        y: 0,
        w: 900,
        h: 1200,
      },
    },
    edges: [],
    notes: {},
  });
  await writeJsonFile(path.join(trashedMain, "murasaki.flows.json"), {
    schemaVersion: "1",
    flows: [],
  });
  await writeTextFile(
    path.join(trashedMain, "src", "pages", "HomePage.tsx"),
    "export function HomePage() { return <main>Poster</main>; }\n",
  );
  await writeTextFile(path.join(trashedMain, ".gitignore"), "node_modules\n");
  initEmbeddedRepo(trashedMain, "milestone: legacy trashed workspace");

  // 5. Legacy SQLite DB, attachments and previews plus deprecated scratch dirs.
  const dbDir = path.join(homeDir, "state");
  await mkdir(dbDir, { recursive: true });
  const legacyDb = new DatabaseSync(path.join(dbDir, "murasaki.db"));
  legacyDb.exec(`
    CREATE TABLE agent_sessions (
      asset_key TEXT PRIMARY KEY, active_adapter_id TEXT NOT NULL, active_model TEXT,
      active_effort TEXT, updated_at TEXT NOT NULL
    );
    INSERT INTO agent_sessions VALUES
      ('p-c9a1c1', 'codex', 'old-model', 'low', '2026-01-01T00:00:00.000Z'),
      ('p-c9a1c1::t-2b2562fe', 'claude-code', 'new-model', 'high', '2026-01-05T00:00:00.000Z'),
      ('ds:ds-a8dc16', 'claude-code', 'ds-default', NULL, '2026-01-02T00:00:00.000Z'),
      ('ds:ds-a8dc16::t-aaaa1111', 'codex', 'ds-thread-model', 'medium', '2026-01-03T00:00:00.000Z'),
      ('p-32b053', 'codex', 'p32-model', NULL, '2026-01-02T00:00:00.000Z'),
      ('p-32b053::t-bbbb2222', 'codex', 'p32-latest', 'high', '2026-01-06T00:00:00.000Z'),
      ('event-poster-demo', 'codex', 'event-model', NULL, '2026-01-02T00:00:00.000Z'),
      ('event-poster-demo::t-37490a5c', 'codex', 'event-latest', 'medium', '2026-01-07T00:00:00.000Z'),
      ('p-29d263::t-cf55bb69', 'claude-code', 'p29-model', 'medium', '2026-01-04T00:00:00.000Z'),
      ('ds:shadcn-ui', 'codex', 'orphan-shadcn', NULL, '2026-01-01T00:00:00.000Z'),
      ('ds:kibo-ui', 'codex', 'orphan-kibo', NULL, '2026-01-01T00:00:00.000Z');

    CREATE TABLE agent_threads (
      id TEXT PRIMARY KEY, asset_key TEXT NOT NULL, bound_draft_id TEXT, title TEXT NOT NULL,
      active_adapter_id TEXT NOT NULL, active_model TEXT, active_effort TEXT,
      is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO agent_threads VALUES
      ('ds:ds-a8dc16::t-ct-1', 'ds:ds-a8dc16', 'draft-1', 'DS Thread', 'claude-code', 'ds-model', 'high', 1, '2026-01-01T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
      ('p-c9a1c1::t-2b2562fe', 'p-c9a1c1', NULL, 'Campaign Thread', 'claude-code', 'new-model', 'high', 1, '2026-01-02T00:00:00.000Z', '2026-01-05T00:00:00.000Z'),
      ('p-c9a1c1::t-cccc3333', 'p-c9a1c1', NULL, 'Campaign Legacy Thread', 'codex', 'old-thread-model', 'low', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
      ('ds:kibo-ui::t-57e230de', 'ds:kibo-ui', 'd-kibo-31ae64', 'Orphan Kibo Thread', 'codex', NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
      ('ds:shadcn-ui::t-eddf4444', 'ds:shadcn-ui', NULL, 'Orphan Shadcn Thread', 'codex', NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
      ('p-29d263::t-cf55bb69', 'p-29d263', NULL, 'Trashed Thread', 'claude-code', 'p29-model', 'medium', 1, '2026-01-04T00:00:00.000Z', '2026-01-04T00:00:00.000Z'),
      ('p-32b053::t-thread-1', 'p-32b053', NULL, 'Paper Ink Thread', 'codex', 'p32-latest', 'high', 1, '2026-01-04T00:00:00.000Z', '2026-01-06T00:00:00.000Z');

    CREATE TABLE agent_messages (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL,
      adapter_id TEXT, model TEXT, text TEXT NOT NULL, thought_text TEXT, stop_reason TEXT,
      tool_calls_json TEXT, parts_json TEXT, marker_kind TEXT, marker_meta_json TEXT, timestamp TEXT NOT NULL
    );
    INSERT INTO agent_messages (id, thread_id, seq, role, text, timestamp) VALUES
      ('msg-keep', 'ds:ds-a8dc16::t-ct-1', 1, 'user', 'Keep this message', '2026-01-03T00:00:00.000Z'),
      ('msg-orphan', 'ds:kibo-ui::t-57e230de', 1, 'user', 'Drop orphan message', '2026-01-01T00:00:00.000Z');

    CREATE TABLE agent_provider_threads (
      thread_id TEXT NOT NULL, adapter_id TEXT NOT NULL, native_thread_id TEXT NOT NULL,
      last_synced_seq INTEGER NOT NULL DEFAULT 0, cwd TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, adapter_id)
    );
    INSERT INTO agent_provider_threads VALUES
      ('ds:ds-a8dc16::t-ct-1', 'claude-code', 'native-ds-1', 2, '${path.join(homeDir, "design-systems", "ds-a8dc16")}', '2026-01-03T00:00:00.000Z'),
      ('p-c9a1c1::t-2b2562fe', 'claude-code', 'native-pc-1', 4, '${path.join(homeDir, "projects", "p-c9a1c1", "main")}', '2026-01-05T00:00:00.000Z'),
      ('p-29d263::t-cf55bb69', 'codex', 'native-p29', 1, '${path.join(homeDir, "projects", "p-29d263", "main")}', '2026-01-04T00:00:00.000Z'),
      ('ds:kibo-ui::t-57e230de', 'codex', 'native-kibo', 0, '/legacy/design-systems/kibo-ui', '2026-01-01T00:00:00.000Z');

    CREATE TABLE comment_threads (
      id TEXT PRIMARY KEY, draft_key TEXT NOT NULL, project_id TEXT NOT NULL, draft_id TEXT NOT NULL,
      route TEXT NOT NULL, anchor_kind TEXT NOT NULL DEFAULT 'element', anchor_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO comment_threads VALUES
      ('cmt-1', 'ds:ds-a8dc16::main', 'ds:ds-a8dc16', 'main', '/', 'general', '{"kind":"general"}', 'open', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
      ('cmt-2', 'p-c9a1c1', 'p-c9a1c1', 'main', '/', 'general', '{"kind":"general"}', 'open', '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z');

    CREATE TABLE comment_messages (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, author_role TEXT NOT NULL, author_name TEXT,
      body TEXT NOT NULL, attachments_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES comment_threads (id) ON DELETE CASCADE
    );
    INSERT INTO comment_messages VALUES
      ('cm-1', 'cmt-1', 'human', 'Ada', 'Looks great', '[{"id":"att-1","path":"${path.join(homeDir, "state", "attachments", "ds_ds-a8dc16", "a.png")}","mimeType":"image/png"}]', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
      ('cm-2', 'cmt-2', 'agent', 'Murasaki', 'Revised canvas', NULL, '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z');
  `);
  legacyDb.close();

  await writeTextFile(
    path.join(homeDir, "state", "attachments", "ds_ds-a8dc16", "a.png"),
    "PNG-BYTES",
  );
  await writeTextFile(path.join(homeDir, "runtime", "previews", "p-c9a1c1.jpg"), "JPEG-BYTES");
  await writeTextFile(
    path.join(homeDir, "review-worktrees", "p-c9a1c1", "draft-v1", "scratch.txt"),
    "legacy scratch\n",
  );
  await writeJsonFile(path.join(homeDir, "runtime", "workspace-ds", "p-c9a1c1", "ds.json"), {
    id: "ds-a8dc16",
  });
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
  if (!existsSync(filePath)) return undefined;
  return readFile(filePath, "utf8");
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const manager = managersToCleanup.pop();
    if (manager) {
      await manager.stopAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (!dir) continue;
    await makeTreeWritableRecursive(dir).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("TC-19: home migrator idempotent migration over heterogeneous legacy fixtures", () => {
  it("migrates attachments, store snapshots, DS workspace, trash, git stores and SQLite twice idempotently and renders specimens", async () => {
    const homeDir = await createTempHome();
    await createLegacyHomeFixture(homeDir);

    const first = await migrateMurasakiHome(homeDir);
    expect(first.migratedStoreSnapshots).toEqual(["ds-a8dc16@0.1.0"]);
    expect(first.migratedDesignSystems).toEqual(["ds-a8dc16"]);
    expect(first.migratedTrashedWorkspaces).toEqual(["p-29d263"]);
    expect(first.renamedGitStores).toContain("project-p-c9a1c1.git->p-c9a1c1.git");
    expect(first.stateDbMigrated).toBe(true);

    const second = await migrateMurasakiHome(homeDir);
    expect(second.migratedStoreSnapshots).toEqual([]);
    expect(second.migratedDesignSystems).toEqual([]);
    expect(second.migratedTrashedWorkspaces).toEqual([]);
    expect(second.renamedGitStores).toEqual([]);
    expect(second.removedLegacyPaths).toEqual([]);

    // 1. Attachments and previews are preserved byte-for-byte.
    expect(
      await readTextIfExists(path.join(homeDir, "state", "attachments", "ds_ds-a8dc16", "a.png")),
    ).toBe("PNG-BYTES");
    expect(await readTextIfExists(path.join(homeDir, "runtime", "previews", "p-c9a1c1.jpg"))).toBe(
      "JPEG-BYTES",
    );

    // 2. Registry snapshot migration: version-less read-only ds.json + release.json.
    const registryDir = path.join(homeDir, "registry", "design-systems", "ds-a8dc16", "0.1.0");
    const registryManifestRaw = (await readJsonFileJson(
      path.join(registryDir, "ds.json"),
    )) as Record<string, unknown>;
    expect(registryManifestRaw.schemaVersion).toBe("1");
    expect(registryManifestRaw.id).toBe("ds-a8dc16");
    expect(registryManifestRaw.name).toBe("affectUI");
    expect("currentVersion" in registryManifestRaw).toBe(false);
    expect("releases" in registryManifestRaw).toBe(false);
    expect(existsSync(path.join(registryDir, "murasaki.ds.json"))).toBe(false);
    expect(existsSync(path.join(registryDir, ".murasaki-store-ready"))).toBe(false);
    expect(statSync(path.join(registryDir, "ds.json")).mode & 0o777).toBe(0o444);
    expect(statSync(path.join(registryDir, "release.json")).mode & 0o777).toBe(0o444);
    const releaseJson = (await readJsonFileJson(path.join(registryDir, "release.json"))) as Record<
      string,
      unknown
    >;
    expect(releaseJson).toMatchObject({
      dsId: "ds-a8dc16",
      name: "affectUI",
      description: "Paper ink design system",
      version: "0.1.0",
      publishedAt: "2026-02-03T04:05:06.000Z",
    });
    expect((releaseJson.summary as Record<string, unknown>).notes).toBe("Initial affectUI release");
    expect((await validateDesignSystemDir(registryDir)).valid).toBe(true);

    // 3. Top-level DesignSystem workspace migration.
    const dsWorkspaceDir = path.join(homeDir, "workspaces", "ds-a8dc16");
    const dsWorkspaceManifest = (await readJsonFileJson(
      path.join(dsWorkspaceDir, "workspace.json"),
    )) as Record<string, unknown>;
    expect(dsWorkspaceManifest).toMatchObject({
      schemaVersion: "1",
      id: "ds-a8dc16",
      name: "affectUI",
      apps: [],
      designSystems: [],
    });
    for (const file of ["canvas.json", "flows.json", "package.json", "tsconfig.json"]) {
      expect(existsSync(path.join(dsWorkspaceDir, file))).toBe(true);
    }
    const dsWorkspaceCanvas = (await readJsonFileJson(
      path.join(dsWorkspaceDir, "canvas.json"),
    )) as Record<string, unknown>;
    expect(dsWorkspaceCanvas.pages).toEqual([]);
    expect("activePage" in dsWorkspaceCanvas).toBe(false);
    expect(existsSync(path.join(dsWorkspaceDir, "apps"))).toBe(true);
    expect(existsSync(path.join(dsWorkspaceDir, "packages"))).toBe(true);
    expect(existsSync(path.join(dsWorkspaceDir, ".agents", "skills", "example", "SKILL.md"))).toBe(
      true,
    );
    expect(existsSync(path.join(dsWorkspaceDir, "AGENTS.md"))).toBe(true);
    const localDsDir = path.join(dsWorkspaceDir, "design-systems", "ds-a8dc16");
    expect(existsSync(path.join(localDsDir, ".agents"))).toBe(false);
    expect(existsSync(path.join(localDsDir, "AGENTS.md"))).toBe(false);
    const localDsManifest = (await readJsonFileJson(path.join(localDsDir, "ds.json"))) as Record<
      string,
      unknown
    >;
    expect("currentVersion" in localDsManifest).toBe(false);
    expect("releases" in localDsManifest).toBe(false);
    expect((await validateDesignSystemDir(localDsDir)).valid).toBe(true);

    const dsGitDir = path.join(homeDir, "git-stores", "ds-a8dc16.git");
    expect(existsSync(dsGitDir)).toBe(true);
    expect(existsSync(path.join(homeDir, "git-stores", "design-system-ds-a8dc16.git"))).toBe(false);
    expect(
      runGit(["--git-dir", dsGitDir, "tag", "--list", "v*"]).trim(),
      "legacy v* tags are removed",
    ).toBe("");
    const dsLog = runGit(["--git-dir", dsGitDir, "log", "--format=%s"]).trim().split("\n");
    expect(dsLog.length).toBeGreaterThanOrEqual(3);
    expect(dsLog).toContain("milestone: initial design system workspace");
    expect(dsLog).toContain("chore: migrate design system workspace to unified layout");
    const firstRunHead = runGit(["--git-dir", dsGitDir, "rev-parse", "HEAD"]).trim();
    expect(firstRunHead).toHaveLength(40);

    // 4. Workspace normalization: tag cleanup, local DS repair, trash migration and git renames.
    const pC9Manifest = (await readJsonFileJson(
      path.join(homeDir, "workspaces", "p-c9a1c1", "workspace.json"),
    )) as {
      designSystems: Array<Record<string, unknown>>;
    };
    expect(pC9Manifest.designSystems).toEqual([{ id: "ds-a8dc16", version: "0.1.0" }]);
    expect(existsSync(path.join(homeDir, "git-stores", "p-c9a1c1.git"))).toBe(true);
    expect(existsSync(path.join(homeDir, "git-stores", "project-p-c9a1c1.git"))).toBe(false);

    const p32LocalDir = path.join(homeDir, "workspaces", "p-32b053", "design-systems", "local");
    const p32Canvas = (await readJsonFileJson(
      path.join(homeDir, "workspaces", "p-32b053", "canvas.json"),
    )) as Record<string, unknown>;
    expect(p32Canvas.pages).toEqual([]);
    expect("activePage" in p32Canvas).toBe(false);
    expect(existsSync(path.join(p32LocalDir, "manifest.json"))).toBe(false);
    const localManifest = (await readJsonFileJson(path.join(p32LocalDir, "ds.json"))) as Record<
      string,
      unknown
    >;
    expect(localManifest).toMatchObject({
      schemaVersion: "1",
      id: "local",
      name: "Paper Ink",
      description: "Local paper-ink design system",
    });
    expect(typeof localManifest.createdAt).toBe("string");
    const localValidation = await validateDesignSystemDir(p32LocalDir);
    expect(localValidation.issues).toEqual([]);
    expect(localValidation.valid).toBe(true);
    const motionsIndex = (await readJsonFileJson(
      path.join(p32LocalDir, "motions", "index.json"),
    )) as {
      motions: Array<Record<string, unknown>>;
    };
    expect(motionsIndex.motions[0]?.file).toBeUndefined();
    const buttonAsset = (await readJsonFileJson(
      path.join(p32LocalDir, "components", "button.component.json"),
    )) as Record<string, unknown>;
    expect(buttonAsset.specimen).toEqual({
      file: "specimens/PaperInkSpecimens.tsx",
      export: "PaperInkSpecimens",
    });
    expect(buttonAsset.sourceFile).toBeUndefined();
    const paperSpecimenSource = await readTextIfExists(
      path.join(p32LocalDir, "specimens", "PaperInkSpecimens.tsx"),
    );
    expect(paperSpecimenSource).toContain(
      'import { Button } from "../../../apps/main/src/components/Button";',
    );
    expect(paperSpecimenSource).toContain('import "../../../apps/main/src/styles.css";');

    const trashedDir = path.join(homeDir, ".trash", "workspaces", "p-29d263");
    expect(existsSync(trashedDir)).toBe(true);
    expect(existsSync(path.join(trashedDir, "main"))).toBe(false);
    expect(existsSync(path.join(trashedDir, ".git"))).toBe(false);
    expect(existsSync(path.join(trashedDir, "murasaki.project.json"))).toBe(false);
    expect(existsSync(path.join(trashedDir, "murasaki.canvas.json"))).toBe(false);
    expect(existsSync(path.join(trashedDir, "murasaki.flows.json"))).toBe(false);
    expect((await lstat(path.join(trashedDir, ".agents"))).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(trashedDir, "AGENTS.md"))).toBe(true);
    expect(await readJsonFileJson(path.join(trashedDir, ".trashed.json"))).toEqual({
      trashedAt: "2026-02-10T03:04:05.000Z",
    });
    const trashedManifest = (await readJsonFileJson(
      path.join(trashedDir, "workspace.json"),
    )) as Record<string, unknown>;
    expect(trashedManifest).toMatchObject({
      schemaVersion: "1",
      id: "p-29d263",
      name: "Trashed Event Poster",
      designSystems: [{ id: "ds-a8dc16", version: "0.1.0" }],
    });
    expect(existsSync(path.join(homeDir, "git-stores", "p-29d263.git"))).toBe(true);

    // 5. SQLite migration: single-key sessions, orphan cleanup, cwd rewrite, comments preserved.
    const migratedDb = new DatabaseSync(path.join(homeDir, "state", "murasaki.db"));
    try {
      const sessionRows = migratedDb
        .prepare(
          "SELECT workspace_id, active_adapter_id, active_model FROM agent_sessions ORDER BY workspace_id",
        )
        .all() as Array<Record<string, unknown>>;
      expect(sessionRows).toEqual([
        { workspace_id: "ds-a8dc16", active_adapter_id: "codex", active_model: "ds-thread-model" },
        {
          workspace_id: "event-poster-demo",
          active_adapter_id: "codex",
          active_model: "event-latest",
        },
        { workspace_id: "p-29d263", active_adapter_id: "claude-code", active_model: "p29-model" },
        { workspace_id: "p-32b053", active_adapter_id: "codex", active_model: "p32-latest" },
        { workspace_id: "p-c9a1c1", active_adapter_id: "claude-code", active_model: "new-model" },
      ]);
      const threadCols = migratedDb.prepare("PRAGMA table_info(agent_threads)").all() as Array<{
        name?: string;
      }>;
      expect(threadCols.some((col) => col.name === "bound_draft_id")).toBe(false);
      const threadRows = migratedDb
        .prepare("SELECT id, workspace_id FROM agent_threads ORDER BY id")
        .all() as Array<Record<string, unknown>>;
      expect(threadRows.map((row) => row.id)).toEqual([
        "ds-a8dc16::t-ct-1",
        "p-29d263::t-cf55bb69",
        "p-32b053::t-thread-1",
        "p-c9a1c1::t-2b2562fe",
        "p-c9a1c1::t-cccc3333",
      ]);
      expect(threadRows.every((row) => !String(row.id).startsWith("ds:"))).toBe(true);
      expect(threadRows.find((row) => row.id === "ds-a8dc16::t-ct-1")?.workspace_id).toBe(
        "ds-a8dc16",
      );
      const providerRows = migratedDb
        .prepare(
          "SELECT thread_id, adapter_id, native_thread_id, cwd FROM agent_provider_threads ORDER BY thread_id",
        )
        .all() as Array<Record<string, unknown>>;
      expect(providerRows).toEqual([
        {
          thread_id: "ds-a8dc16::t-ct-1",
          adapter_id: "claude-code",
          native_thread_id: "native-ds-1",
          cwd: path.join(homeDir, "workspaces", "ds-a8dc16"),
        },
        {
          thread_id: "p-29d263::t-cf55bb69",
          adapter_id: "codex",
          native_thread_id: "native-p29",
          cwd: path.join(homeDir, "workspaces", "p-29d263"),
        },
        {
          thread_id: "p-c9a1c1::t-2b2562fe",
          adapter_id: "claude-code",
          native_thread_id: "native-pc-1",
          cwd: path.join(homeDir, "workspaces", "p-c9a1c1"),
        },
      ]);
      const commentCols = migratedDb.prepare("PRAGMA table_info(comment_threads)").all() as Array<{
        name?: string;
      }>;
      expect(commentCols.some((col) => col.name === "draft_key")).toBe(false);
      expect(commentCols.some((col) => col.name === "draft_id")).toBe(false);
      const commentThreadRows = migratedDb
        .prepare("SELECT id, workspace_id FROM comment_threads ORDER BY id")
        .all() as Array<Record<string, unknown>>;
      expect(commentThreadRows).toEqual([
        { id: "cmt-1", workspace_id: "ds-a8dc16" },
        { id: "cmt-2", workspace_id: "p-c9a1c1" },
      ]);
      const commentMessages = migratedDb
        .prepare("SELECT id, thread_id, body, attachments_json FROM comment_messages ORDER BY id")
        .all() as Array<Record<string, unknown>>;
      expect(commentMessages).toHaveLength(2);
      expect(commentMessages[0]?.body).toBe("Looks great");
      expect(String(commentMessages[0]?.attachments_json ?? "")).toContain("ds_ds-a8dc16/a.png");
      expect(commentMessages[1]?.body).toBe("Revised canvas");
      const messageRows = migratedDb
        .prepare("SELECT id, thread_id FROM agent_messages ORDER BY id")
        .all() as Array<Record<string, unknown>>;
      expect(messageRows).toEqual([{ id: "msg-keep", thread_id: "ds-a8dc16::t-ct-1" }]);
    } finally {
      migratedDb.close();
    }

    // 6. Deprecated directories removed; legacy store/ds and scratch dirs gone.
    for (const obsolete of [
      "design-systems",
      "store",
      "review-worktrees",
      ".trash/projects",
      "runtime/workspace-ds",
    ]) {
      expect(existsSync(path.join(homeDir, obsolete)), `${obsolete} should be removed`).toBe(false);
    }

    // Second run kept git history and normalized files stable.
    expect(runGit(["--git-dir", dsGitDir, "rev-parse", "HEAD"]).trim()).toBe(firstRunHead);
    expect(
      await readTextIfExists(path.join(homeDir, "workspaces", "p-c9a1c1", "workspace.json")),
    ).toBe(`${JSON.stringify(pC9Manifest, null, 2)}\n`);

    // WorkspaceService lists all workspaces and restores the migrated trash workspace.
    const workspaceService = new WorkspaceService({ homeDir });
    const allWorkspaces = await workspaceService.list({ trashed: "all" });
    expect(allWorkspaces.map((workspace) => workspace.id).sort()).toEqual([
      "ds-a8dc16",
      "event-poster-demo",
      "p-29d263",
      "p-32b053",
      "p-c9a1c1",
      "saas-app-demo",
    ]);
    const trashedSummary = allWorkspaces.find((workspace) => workspace.id === "p-29d263");
    expect(trashedSummary?.trashedAt).toBe("2026-02-10T03:04:05.000Z");
    const restored = await workspaceService.restore("p-29d263");
    expect(restored.id).toBe("p-29d263");
    expect(restored.trashedAt).toBeUndefined();
    expect(existsSync(path.join(homeDir, "workspaces", "p-29d263", "workspace.json"))).toBe(true);
    expect(existsSync(path.join(homeDir, ".trash", "workspaces", "p-29d263"))).toBe(false);
    expect(existsSync(path.join(homeDir, "git-stores", "p-29d263.git"))).toBe(true);

    // 7. PreviewRuntimeManager + headless Chromium renders ds-a8dc16 cross-directory specimen.
    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const localServer = await manager.start({ workspaceId: "ds-a8dc16" });
    const campaignServer = await manager.start({ workspaceId: "p-c9a1c1" });
    const paperServer = await manager.start({ workspaceId: "p-32b053" });
    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const assertBoardSpecimen = async (input: {
        serverUrl: string;
        dsId: string;
        testId: string;
        expectedText: string;
      }): Promise<void> => {
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        const failedResponses: string[] = [];
        const consoleErrors: string[] = [];
        const pageErrors: string[] = [];
        const onResponse = (response: { status: () => number; url: () => string }): void => {
          if (response.status() >= 400) {
            failedResponses.push(`${response.status()} ${response.url()}`);
          }
        };
        const onConsole = (message: { type: () => string; text: () => string }): void => {
          if (message.type() === "error") consoleErrors.push(message.text());
        };
        const onPageError = (error: Error): void => {
          pageErrors.push(error.message);
        };
        page.on("response", onResponse as never);
        page.on("console", onConsole as never);
        page.on("pageerror", onPageError);
        try {
          await page.goto(
            `${input.serverUrl}/__murasaki/render?builtin=ds-language&dsId=${encodeURIComponent(input.dsId)}&section=motion&locale=zh-CN`,
            { waitUntil: "networkidle" },
          );
          await page.waitForSelector(`[data-testid="${input.testId}"]`);
          expect(await page.textContent(`[data-testid="${input.testId}"]`)).toContain(
            input.expectedText,
          );
          expect(await page.locator('[data-murasaki-error="true"]').count()).toBe(0);
          expect(await page.locator("[data-murasaki-specimen-error='true']").count()).toBe(0);
          expect(failedResponses).toEqual([]);
          expect(consoleErrors).toEqual([]);
          expect(pageErrors).toEqual([]);
        } finally {
          page.off("response", onResponse as never);
          page.off("console", onConsole as never);
          page.off("pageerror", onPageError);
          await page.close();
        }
      };

      await assertBoardSpecimen({
        serverUrl: localServer.url,
        dsId: "ds-a8dc16",
        testId: "affectui-specimen",
        expectedText: "affectUI Specimen Ready",
      });
      // External registry snapshot reference from p-c9a1c1 resolves the same cross-directory imports.
      await assertBoardSpecimen({
        serverUrl: campaignServer.url,
        dsId: "ds-a8dc16",
        testId: "affectui-specimen",
        expectedText: "affectUI Specimen Ready",
      });
      // Repaired local Paper Ink design system renders its specimen too.
      await assertBoardSpecimen({
        serverUrl: paperServer.url,
        dsId: "local",
        testId: "paper-ink-specimen",
        expectedText: "Paper Ink Specimen Ready",
      });
    } finally {
      await browser.close();
    }
  }, 180_000);
});

async function readJsonFileJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, "utf8")) as unknown;
}

// Keep the state-db chained-migration behavior covered on the same migrated database.
describe("home migrator SQLite postconditions", () => {
  it("leaves a reopenable single-key database readable through MurasakiStateDb", async () => {
    const homeDir = await createTempHome();
    await createLegacyHomeFixture(homeDir);
    await migrateMurasakiHome(homeDir);
    await migrateMurasakiHome(homeDir);
    const db = new MurasakiStateDb(homeDir);
    try {
      expect(db.getSessionMeta("p-c9a1c1")?.activeModel).toBe("new-model");
      expect(db.getSessionMeta("kibo-ui")).toBeNull();
      expect(db.getThread("ds-a8dc16::t-ct-1")?.workspaceId).toBe("ds-a8dc16");
      expect(db.getProviderThread("ds-a8dc16::t-ct-1", "claude-code")?.cwd).toBe(
        path.join(homeDir, "workspaces", "ds-a8dc16"),
      );
      expect(db.listCommentMessages("cmt-1")).toHaveLength(1);
    } finally {
      db.close();
    }
  }, 60_000);
});
