import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  DesignSystemService,
  PageCheckService,
  ProjectService,
  writeJsonAtomic,
} from "../../packages/core/dist/index.js";

const execFileAsync = promisify(execFile);

const BENCHMARK_PAGES = [
  {
    file: "DashboardPage.tsx",
    title: "Operations Dashboard",
    action: "Export Snapshot",
    pattern: "crud-list-page",
    rows: ["Orders Today: 142", "Pending Approvals: 8"],
  },
  {
    file: "OrdersListPage.tsx",
    title: "Orders Management",
    action: "Create Order",
    pattern: "crud-list-page",
    rows: ["ORD-1041 · Completed", "ORD-1042 · Pending Review"],
  },
  {
    file: "OrderDetailPage.tsx",
    title: "Order Detail",
    action: "Cancel Order",
    pattern: "destructive-confirm-modal",
    rows: ["Customer: Northwind Retail", "Total: $4,280.00"],
  },
  {
    file: "UsersListPage.tsx",
    title: "Workspace Members",
    action: "Invite Member",
    pattern: "crud-list-page",
    rows: ["alice@example.com · Admin", "bob@example.com · Operator"],
  },
  {
    file: "RolesPermissionsPage.tsx",
    title: "Roles & Permissions",
    action: "Create Role",
    pattern: "crud-list-page",
    rows: ["Admin · Full Access", "Viewer · Read Only"],
  },
  {
    file: "AuditLogsPage.tsx",
    title: "Security Audit Logs",
    action: "Download CSV",
    pattern: "crud-list-page",
    rows: ["2026-11-21 · Role updated", "2026-11-21 · API key rotated"],
  },
  {
    file: "BillingOverviewPage.tsx",
    title: "Billing & Invoices",
    action: "Update Payment",
    pattern: "crud-list-page",
    rows: ["INV-2026-11 · Paid", "INV-2026-10 · Paid"],
  },
  {
    file: "IntegrationsPage.tsx",
    title: "Connected Integrations",
    action: "Add Webhook",
    pattern: "crud-list-page",
    rows: ["ERP Sync · Connected", "Warehouse Feed · Healthy"],
  },
  {
    file: "NotificationSettingsPage.tsx",
    title: "Notification Rules",
    action: "Save Rules",
    pattern: "destructive-confirm-modal",
    rows: ["Order Failure Alert · Enabled", "Weekly Digest · Enabled"],
  },
  {
    file: "WorkspaceSettingsPage.tsx",
    title: "Workspace Settings",
    action: "Save Settings",
    pattern: "destructive-confirm-modal",
    rows: ["Region: ap-east-1", "Retention: 90 days"],
  },
];

function renderBenchmarkPage(page) {
  return [
    'import { Button } from "../components/Button";',
    "",
    `export function ${page.file.replace(/\.tsx$/, "")}() {`,
    "  return (",
    `    <main data-murasaki-page="${page.file.replace(/\.tsx$/, "")}" data-murasaki-pattern="${page.pattern}" style={{ padding: "var(--primitive-space-6)", background: "var(--semantic-bg-canvas)", color: "var(--semantic-text-primary)", minHeight: "100vh" }}>`,
    '      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--primitive-space-6)" }}>',
    `        <h1 style={{ margin: 0 }}>${page.title}</h1>`,
    `        <Button variant="primary">${page.action}</Button>`,
    "      </header>",
    '      <section style={{ background: "var(--semantic-bg-surface)", border: "1px solid var(--semantic-border-default)", borderRadius: "var(--primitive-radius-md)", padding: "var(--primitive-space-4)" }}>',
    ...page.rows.map((row) => `        <div>${row}</div>`),
    "      </section>",
    "    </main>",
    "  );",
    "}",
    "",
  ].join("\n");
}

export async function resetBenchmark(homeDir) {
  const resolvedHome = path.resolve(homeDir);
  await rm(resolvedHome, { recursive: true, force: true });

  const dsService = new DesignSystemService({ homeDir: resolvedHome });
  const dsSummary = await dsService.init({
    id: "b2b-admin-ds",
    name: "B2B Admin Design System",
    description: "10-page B-end baseline design system (deliberately without Drawer at v0.1.0)",
  });

  // Seed Patterns (no Drawer pattern yet), Exemplars, and Accepted DDRs
  await writeJsonAtomic(path.join(dsSummary.sandboxPath, "patterns", "index.json"), {
    patterns: [
      {
        id: "crud-list-page",
        name: "CRUD List Page",
        description:
          "Standard B-end table page with top-right primary action and horizontal filter toolbar.",
        slots: [
          { name: "header", required: true, description: "Page title left, primary CTA right" },
          {
            name: "filters",
            required: true,
            description: "Horizontal search and status filter bar",
          },
          { name: "table", required: true, description: "Structured data table surface" },
        ],
        triggers: ["B-end entity listing view"],
        components: ["button"],
      },
      {
        id: "destructive-confirm-modal",
        name: "Destructive Confirm Modal",
        description: "Centered confirmation prompt for irreversible deletions or cancellations.",
        slots: [
          { name: "title", required: true, description: "Explicit consequence statement" },
          {
            name: "actions",
            required: true,
            description: "Cancel secondary left, destructive right",
          },
        ],
        triggers: ["Delete or cancel action"],
        components: ["button"],
      },
    ],
  });

  await writeJsonAtomic(path.join(dsSummary.sandboxPath, "exemplars", "index.json"), {
    exemplars: [
      {
        id: "orders-list",
        name: "Orders List",
        route: "/orders",
        description: "Canonical CRUD list layout exemplar.",
        patterns: ["crud-list-page"],
        components: ["button"],
      },
      {
        id: "workspace-settings",
        name: "Workspace Settings",
        route: "/settings/workspace",
        description: "Canonical settings & destructive action exemplar.",
        patterns: ["destructive-confirm-modal"],
        components: ["button"],
      },
    ],
  });

  await writeJsonAtomic(path.join(dsSummary.sandboxPath, "ddr", "index.json"), {
    ddrs: [
      {
        id: "ddr-0001",
        title: "Top-right primary action placement",
        status: "Accepted",
        rationale: "Consistent scan path across all B-end operational modules.",
        decision: "Place the page-level primary CTA Button at the top-right of the page header.",
        createdAt: "2026-11-20T00:00:00.000Z",
      },
      {
        id: "ddr-0002",
        title: "Horizontal filter bar above tables",
        status: "Accepted",
        rationale: "Keeps table width maximized under the sidebar-top-header shell.",
        decision: "Render list filters in a horizontal bar directly above the data surface.",
        createdAt: "2026-11-20T00:00:00.000Z",
      },
    ],
  });

  const rel1 = await dsService.release("b2b-admin-ds", {
    version: "0.1.0",
    notes: "10-page B-end benchmark baseline without Drawer",
  });

  const projectService = new ProjectService({
    homeDir: resolvedHome,
    designSystemService: dsService,
  });
  const project = await projectService.init({
    id: "b2b-admin-app",
    name: "B2B Admin Console",
    description: "10-page sanitized pure-UI benchmark application",
    designSystemId: "b2b-admin-ds",
    designSystemVersion: rel1.version,
    uiLibrary: "base-ui",
  });

  // Replace starter HomePage with the 10 B-end baseline pages
  await rm(path.join(project.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"), { force: true });
  await rm(path.join(project.sandboxPath, "src", "mocks", "home.mock.json"), { force: true });

  for (const page of BENCHMARK_PAGES) {
    await writeFile(
      path.join(project.sandboxPath, "apps", "main", "src", "pages", page.file),
      renderBenchmarkPage(page),
      "utf8",
    );
  }

  await writeFile(
    path.join(project.sandboxPath, "apps", "main", "src", "App.tsx"),
    [
      'import { OrdersListPage } from "./pages/OrdersListPage";',
      "",
      "export function App() {",
      "  return <OrdersListPage />;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );

  const gitDir = projectService.homeStore.getGitStoreDir("project", project.id);
  const gitBaseArgs = ["--git-dir", gitDir, "--work-tree", project.sandboxPath];
  await execFileAsync("git", [...gitBaseArgs, "add", "-A"], { cwd: project.sandboxPath });
  await execFileAsync(
    "git",
    [...gitBaseArgs, "commit", "-m", "chore: seed 10 sanitized B-end baseline pages"],
    { cwd: project.sandboxPath },
  );

  const pageCheckService = new PageCheckService({ homeDir: resolvedHome, projectService });
  const report = await pageCheckService.checkPage({
    projectId: "b2b-admin-app",
    skipRuntime: true,
    runTypecheck: false,
  });
  const passed =
    report.floor.syntaxErrors.length === 0 && report.floor.typecheckErrors.length === 0;
  if (!passed) {
    throw new Error(`Benchmark baseline failed PageCheck: ${JSON.stringify(report.floor)}`);
  }

  return {
    homeDir: resolvedHome,
    designSystemVersion: rel1.version,
    projectId: project.id,
    projectSandboxPath: project.sandboxPath,
    pageCount: BENCHMARK_PAGES.length,
    auditPassed: passed,
  };
}

const entryUrl = new URL(import.meta.url).href;
if (process.argv[1] && new URL(`file://${path.resolve(process.argv[1])}`).href === entryUrl) {
  const targetHome = process.argv[2] ?? "/tmp/murasaki-b2b-benchmark";
  const result = await resetBenchmark(targetHome);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
