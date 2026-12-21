import path from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type { CanvasDocument, TargetPlatform } from "../schemas/canvas.js";
import type {
  DesignSystemManifest,
  DtcgTokenGroup,
  Foundation,
  PerceptualPatterns,
} from "../schemas/design-system.js";
import {
  type ExternalDsRef,
  type PresentationFlowsDocument,
  PresentationFlowsDocumentSchema,
  type WorkspaceManifest,
} from "../schemas/workspace.js";

export type WorkspaceTemplateId = "blank" | "pitch-deck" | "event-poster" | "saas-app";

export interface WorkspaceTemplateMeta {
  id: Exclude<WorkspaceTemplateId, "blank">;
  category: "deck" | "poster" | "app";
  frameCount: number;
  aspectLabel: string;
  previewColors: [string, string, string];
}

export const WORKSPACE_TEMPLATES: WorkspaceTemplateMeta[] = [
  {
    id: "pitch-deck",
    category: "deck",
    frameCount: 4,
    aspectLabel: "16:9",
    previewColors: ["#111827", "#f8fafc", "#6366f1"],
  },
  {
    id: "event-poster",
    category: "poster",
    frameCount: 3,
    aspectLabel: "3:4",
    previewColors: ["#18181b", "#f5f0e6", "#ea580c"],
  },
  {
    id: "saas-app",
    category: "app",
    frameCount: 2,
    aspectLabel: "App",
    previewColors: ["#0f172a", "#ffffff", "#2563eb"],
  },
];

export interface StarterWorkspaceInput {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  designSystems: ExternalDsRef[];
  template?: WorkspaceTemplateId;
}

export function createWorkspacePackageJson(id: string): unknown {
  return {
    name: `murasaki-workspace-${id}`,
    version: "0.1.0",
    private: true,
    type: "module",
    murasaki: {
      runtime: "murasaki-ui-sdk",
      zeroNodeModules: true,
    },
  };
}

export function createWorkspaceGitignore(): string {
  return [
    "node_modules",
    "dist/",
    ".murasaki/dist/",
    ".murasaki/.entries/",
    ".claude/",
    ".agents/",
    ".codex/",
    ".gemini/",
    ".minimax/",
    ".cursor/",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".DS_Store",
    "*.tsbuildinfo",
    "",
  ].join("\n");
}

export function createTsConfig(): unknown {
  return {
    compilerOptions: {
      target: "ES2022",
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      module: "ESNext",
      moduleResolution: "Bundler",
      jsx: "react-jsx",
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      resolveJsonModule: true,
      baseUrl: ".",
      paths: {
        "@packages/*": ["packages/*"],
      },
    },
    include: ["apps", "packages", "design-systems"],
  };
}

export function createBlankCanvasJson(): CanvasDocument {
  return {
    schemaVersion: "1",
    pages: [],
    groups: {},
    frames: {},
    edges: [],
    notes: {},
  };
}

export function createInitialFlowsJson(): PresentationFlowsDocument {
  return { schemaVersion: "1", flows: [] };
}

export function createSaasAppFlowsJson(): PresentationFlowsDocument {
  return PresentationFlowsDocumentSchema.parse({
    schemaVersion: "1",
    flows: [
      {
        id: "saas-app-overview-tour",
        title: "SaaS 应用总览导览",
        description: "从桌面端工作区总览出发，展示核心指标并切换到移动端伴侣页查看部署健康度。",
        startFrameId: "desktop-overview",
        steps: [
          {
            ref: "main h1",
            narrate: "桌面端工作区总览展示页面标题与核心指标。",
            delayMs: 2200,
          },
          {
            ref: "header button",
            narrate: "点击 Open Mobile View，可以切换到移动端伴侣页。",
            delayMs: 2200,
          },
          {
            navigate: "mobile-summary",
            ref: "div.bg-zinc-950",
            narrate: "移动端伴侣页同步展示部署健康度与实时状态。",
            delayMs: 2600,
          },
        ],
      },
    ],
  });
}

export function createAppStarterFiles(appName: string): Record<string, string> {
  const safeName = JSON.stringify(appName);
  return {
    "src/pages/HomePage.tsx": `export function HomePage() {
  return (
    <main
      className="min-h-screen p-8 flex items-center justify-center"
      style={{
        background: "var(--semantic-bg-canvas, #ffffff)",
        color: "var(--semantic-text-primary, #111827)",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <div className="text-center flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight m-0">{${safeName}}</h1>
      </div>
    </main>
  );
}
`,
    "src/App.tsx": `import { HomePage } from "./pages/HomePage";

export function App() {
  return <HomePage />;
}
`,
  };
}

// ---------------------------------------------------------------------------
// Presets (pitch-deck / event-poster / saas-app)
// ---------------------------------------------------------------------------

function createPitchDeckFiles(projectName: string): {
  canvas: CanvasDocument;
  files: Record<string, string>;
} {
  const safeTitle = JSON.stringify(projectName);
  const deckTsx = `import { ArrowUpRight, Layers, Sparkles, TrendingUp, Zap } from "lucide-react";

const DECK_TITLE = ${safeTitle};

function SlideShell({
  index,
  total,
  dark = false,
  children,
}: {
  index: number;
  total: number;
  dark?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={
        dark
          ? "relative flex h-[720px] w-[1280px] flex-col justify-between overflow-hidden bg-zinc-950 p-16 text-zinc-50"
          : "relative flex h-[720px] w-[1280px] flex-col justify-between overflow-hidden bg-white p-16 text-zinc-900"
      }
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <div className="flex items-center justify-between text-xs font-medium tracking-widest uppercase opacity-60">
        <span>{DECK_TITLE}</span>
        <span className="font-mono">
          {String(index).padStart(2, "0")} / {String(total).padStart(2, "0")}
        </span>
      </div>
      <div className="flex flex-1 flex-col justify-center">{children}</div>
      <div className="flex items-center justify-between border-t border-current/10 pt-5 text-xs opacity-50">
        <span>Murasaki Presentation Deck</span>
        <span>16:9 Widescreen · Press ← / → to navigate</span>
      </div>
    </div>
  );
}

export function CoverSlide() {
  return (
    <SlideShell index={1} total={4} dark>
      <div className="max-w-4xl space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/15 px-3.5 py-1.5 text-xs font-medium text-indigo-300">
          <Sparkles className="size-3.5" />
          <span>Product Vision · 2026</span>
        </div>
        <h1 className="text-6xl font-semibold tracking-tight leading-[1.08]">{DECK_TITLE}</h1>
        <p className="max-w-2xl text-xl leading-relaxed text-zinc-400">
          A clear narrative arc structured across a 2×2 visual canvas grid — editable directly as
          live components and playable fullscreen with keyboard controls.
        </p>
      </div>
    </SlideShell>
  );
}

export function ProblemSlide() {
  const points = [
    {
      num: "01",
      title: "Fragmented Design Artifacts",
      desc: "Static slides drift away from live UI components within days of every release.",
    },
    {
      num: "02",
      title: "Slow Visual Alignment",
      desc: "Long text specs hide layout trade-offs until engineering has already built them.",
    },
    {
      num: "03",
      title: "Manual Multi-Format Redraws",
      desc: "Product reviews, pitch decks, and launch visuals all duplicate the same data.",
    },
  ];
  return (
    <SlideShell index={2} total={4}>
      <div className="space-y-10">
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-indigo-600 uppercase">
            01 · The Problem
          </p>
          <h2 className="text-4xl font-semibold tracking-tight">
            Why static decks slow down product teams
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-6">
          {points.map((pt) => (
            <div key={pt.num} className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-7">
              <div className="font-mono text-sm font-semibold text-indigo-600">{pt.num}</div>
              <h3 className="mt-4 text-xl font-semibold text-zinc-900">{pt.title}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-zinc-600">{pt.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </SlideShell>
  );
}

export function SolutionSlide() {
  const pillars = [
    { icon: Layers, title: "Live Grid Canvas", desc: "Inspect all slides together in a 2×2 grid." },
    { icon: Zap, title: "Instant Present Mode", desc: "Fullscreen 16:9 playback with ← / → keys." },
    { icon: TrendingUp, title: "Design System Backed", desc: "Reuse real components and data tokens." },
  ];
  return (
    <SlideShell index={3} total={4}>
      <div className="grid grid-cols-12 items-center gap-10">
        <div className="col-span-5 space-y-4">
          <p className="text-xs font-semibold tracking-widest text-indigo-600 uppercase">
            02 · The Approach
          </p>
          <h2 className="text-4xl font-semibold tracking-tight leading-tight">
            One canvas for product UI, decks, and campaign visuals
          </h2>
          <p className="text-base leading-relaxed text-zinc-600">
            Author slides as clean React layouts with deterministic spacing, then iterate visually
            with AI right on the canvas.
          </p>
        </div>
        <div className="col-span-7 flex flex-col gap-4">
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="flex items-start gap-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
              >
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Icon className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-zinc-900">{item.title}</h3>
                  <p className="mt-1 text-sm text-zinc-600">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </SlideShell>
  );
}

export function MetricsSlide() {
  const stats = [
    { label: "Faster design alignment", value: "3.4×", delta: "+68% YoY" },
    { label: "Reusable visual blocks", value: "100%", delta: "Zero redraws" },
    { label: "Time to clickable deck", value: "12 min", delta: "Down from 2d" },
  ];
  return (
    <SlideShell index={4} total={4} dark>
      <div className="space-y-10">
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-indigo-400 uppercase">
            03 · Impact & Next Steps
          </p>
          <h2 className="text-4xl font-semibold tracking-tight">
            Measurable leverage across every launch
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-6">
          {stats.map((s) => (
            <div
              key={s.label}
              className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-8"
            >
              <div className="flex items-center justify-between text-xs text-emerald-400">
                <span className="font-mono">{s.delta}</span>
                <ArrowUpRight className="size-4" />
              </div>
              <div className="mt-5 text-5xl font-semibold tracking-tight tabular-nums">{s.value}</div>
              <div className="mt-2 text-sm text-zinc-400">{s.label}</div>
            </div>
          ))}
        </div>
      </div>
    </SlideShell>
  );
}
`;

  const canvas: CanvasDocument = {
    schemaVersion: "1",
    activePage: "deck",
    pages: [{ id: "deck", name: "Deck Slides", appId: "main" }],
    groups: {
      "grp-slides": {
        page: "deck",
        title: "16:9 Pitch Deck (2×2 Grid)",
        kind: "flow",
        frames: ["slide-1-cover", "slide-2-problem", "slide-3-solution", "slide-4-metrics"],
      },
    },
    frames: {
      "slide-1-cover": {
        page: "deck",
        appId: "main",
        title: "01 · Cover",
        file: "apps/main/src/pages/PitchDeck.tsx",
        export: "CoverSlide",
        x: 0,
        y: 0,
        w: 1280,
        h: 720,
      },
      "slide-2-problem": {
        page: "deck",
        appId: "main",
        title: "02 · Problem",
        file: "apps/main/src/pages/PitchDeck.tsx",
        export: "ProblemSlide",
        x: 1360,
        y: 0,
        w: 1280,
        h: 720,
      },
      "slide-3-solution": {
        page: "deck",
        appId: "main",
        title: "03 · Solution",
        file: "apps/main/src/pages/PitchDeck.tsx",
        export: "SolutionSlide",
        x: 0,
        y: 800,
        w: 1280,
        h: 720,
      },
      "slide-4-metrics": {
        page: "deck",
        appId: "main",
        title: "04 · Impact",
        file: "apps/main/src/pages/PitchDeck.tsx",
        export: "MetricsSlide",
        x: 1360,
        y: 800,
        w: 1280,
        h: 720,
      },
    },
    edges: [],
    notes: {},
  };

  return {
    canvas,
    files: {
      "apps/main/src/pages/PitchDeck.tsx": deckTsx,
      "apps/main/src/App.tsx": `import { CoverSlide } from "./pages/PitchDeck";\n\nexport function App() {\n  return <CoverSlide />;\n}\n`,
    },
  };
}

function createEventPosterFiles(projectName: string): {
  canvas: CanvasDocument;
  files: Record<string, string>;
} {
  const safeTitle = JSON.stringify(projectName);
  const postersTsx = `import { Calendar, MapPin, Sparkles } from "lucide-react";

const EVENT_TITLE = ${safeTitle};

export function HeroPoster() {
  return (
    <div
      className="flex h-[1200px] w-[900px] flex-col justify-between bg-[#f5f0e6] p-14 text-zinc-950"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <div className="flex items-center justify-between border-b border-zinc-950/15 pb-6 text-xs font-semibold tracking-[0.22em] uppercase">
        <span>Annual Design Symposium</span>
        <span>Edition 04</span>
      </div>

      <div className="space-y-8">
        <div className="inline-flex items-center gap-2 rounded-full bg-orange-600 px-4 py-1.5 text-xs font-semibold tracking-wider text-white uppercase">
          <Sparkles className="size-3.5" />
          <span>Keynote & Live Studio</span>
        </div>
        <h1 className="text-[84px] font-bold tracking-[-0.04em] leading-[0.95]">
          {EVENT_TITLE}
        </h1>
        <p className="max-w-xl text-2xl leading-relaxed text-zinc-700">
          Craft, systems thinking, and AI-assisted visual prototyping in one afternoon.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-6 border-t border-zinc-950/15 pt-8">
        <div className="flex items-start gap-3">
          <Calendar className="mt-1 size-5 text-orange-600" />
          <div>
            <div className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">Date</div>
            <div className="mt-1 text-lg font-semibold">Oct 24 · 14:00 – 19:00</div>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <MapPin className="mt-1 size-5 text-orange-600" />
          <div>
            <div className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">Venue</div>
            <div className="mt-1 text-lg font-semibold">West Bund Art Center, Hall B</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LineupPoster() {
  const speakers = [
    { name: "Lin Shen", role: "Design Systems Lead", topic: "Tokens Beyond Static Specs" },
    { name: "Maya Chen", role: "Creative Technologist", topic: "Interactive Grids & Motion" },
    { name: "Kenji Sato", role: "Staff Product Designer", topic: "Co-Designing with Agents" },
  ];
  return (
    <div
      className="flex h-[1200px] w-[900px] flex-col justify-between bg-zinc-950 p-14 text-zinc-50"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <div className="flex items-center justify-between border-b border-zinc-800 pb-6 text-xs font-semibold tracking-[0.22em] text-zinc-400 uppercase">
        <span>{EVENT_TITLE}</span>
        <span>Featured Speakers</span>
      </div>

      <div className="space-y-8">
        <h2 className="text-5xl font-bold tracking-tight">Three voices on living interfaces</h2>
        <div className="divide-y divide-zinc-800 border-y border-zinc-800">
          {speakers.map((sp, idx) => (
            <div key={sp.name} className="flex items-baseline justify-between gap-6 py-8">
              <span className="font-mono text-sm text-orange-500">0{idx + 1}</span>
              <div className="flex-1">
                <div className="text-3xl font-semibold">{sp.name}</div>
                <div className="mt-1 text-sm text-zinc-400">{sp.role}</div>
              </div>
              <div className="max-w-xs text-right text-lg font-medium text-zinc-200">{sp.topic}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between text-xs tracking-widest text-zinc-500 uppercase">
        <span>Free RSVP · Limited 200 Seats</span>
        <span>murasaki.studio/events</span>
      </div>
    </div>
  );
}

export function SchedulePoster() {
  const slots = [
    { time: "14:00", title: "Opening Keynote", note: "Main Hall" },
    { time: "15:15", title: "Live Design System Breakdown", note: "Studio Stage" },
    { time: "16:30", title: "Interactive Canvas Critique", note: "Workshop Room" },
    { time: "17:45", title: "Mixer & Open Demos", note: "Atrium" },
  ];
  return (
    <div
      className="flex h-[1200px] w-[900px] flex-col justify-between bg-orange-600 p-14 text-white"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <div className="flex items-center justify-between border-b border-white/25 pb-6 text-xs font-semibold tracking-[0.22em] uppercase">
        <span>{EVENT_TITLE}</span>
        <span>Agenda</span>
      </div>

      <div className="space-y-8">
        <h2 className="text-6xl font-bold tracking-tight">Afternoon Schedule</h2>
        <div className="space-y-4">
          {slots.map((s) => (
            <div
              key={s.time}
              className="flex items-center justify-between rounded-2xl bg-black/15 px-7 py-6 backdrop-blur-xs"
            >
              <span className="font-mono text-2xl font-semibold">{s.time}</span>
              <span className="flex-1 px-8 text-2xl font-semibold">{s.title}</span>
              <span className="rounded-full bg-white/20 px-3.5 py-1 text-xs font-medium uppercase tracking-wider">
                {s.note}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="text-sm font-medium text-white/85">
        Doors open at 13:30 · Coffee & light refreshments provided.
      </div>
    </div>
  );
}
`;

  const canvas: CanvasDocument = {
    schemaVersion: "1",
    activePage: "posters",
    pages: [{ id: "posters", name: "Poster Series", appId: "main" }],
    groups: {
      "grp-posters": {
        page: "posters",
        title: "3:4 Campaign Poster Series",
        kind: "variants",
        frames: ["poster-hero", "poster-lineup", "poster-schedule"],
      },
    },
    frames: {
      "poster-hero": {
        page: "posters",
        appId: "main",
        title: "01 · Hero Poster",
        file: "apps/main/src/pages/EventPosters.tsx",
        export: "HeroPoster",
        x: 0,
        y: 0,
        w: 900,
        h: 1200,
      },
      "poster-lineup": {
        page: "posters",
        appId: "main",
        title: "02 · Speaker Lineup",
        file: "apps/main/src/pages/EventPosters.tsx",
        export: "LineupPoster",
        x: 980,
        y: 0,
        w: 900,
        h: 1200,
      },
      "poster-schedule": {
        page: "posters",
        appId: "main",
        title: "03 · Schedule",
        file: "apps/main/src/pages/EventPosters.tsx",
        export: "SchedulePoster",
        x: 1960,
        y: 0,
        w: 900,
        h: 1200,
      },
    },
    edges: [],
    notes: {},
  };

  return {
    canvas,
    files: {
      "apps/main/src/pages/EventPosters.tsx": postersTsx,
      "apps/main/src/App.tsx": `import { HeroPoster } from "./pages/EventPosters";\n\nexport function App() {\n  return <HeroPoster />;\n}\n`,
    },
  };
}

function createSaasAppFiles(projectName: string): {
  canvas: CanvasDocument;
  files: Record<string, string>;
} {
  const safeTitle = JSON.stringify(projectName);
  const overviewTsx = `import { useRouter } from "@murasaki/runtime";
import { Activity, ArrowRight, CheckCircle2, Layers, Users } from "lucide-react";

const APP_TITLE = ${safeTitle};

export function OverviewPage() {
  const router = useRouter();
  const metrics = [
    { label: "Active Workspaces", value: "1,284", icon: Layers },
    { label: "Team Members", value: "48", icon: Users },
    { label: "Deployment Health", value: "99.94%", icon: Activity },
  ];

  return (
    <div
      className="min-h-screen bg-zinc-50 text-zinc-900"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <header className="flex h-14 items-center justify-between border-b border-zinc-200 bg-white px-8">
        <div className="flex items-center gap-2.5 text-sm font-semibold">
          <span className="size-2.5 rounded-full bg-blue-600" />
          <span>{APP_TITLE}</span>
        </div>
        <button
          type="button"
          onClick={() => router.push("mobile-summary")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
        >
          <span>Open Mobile View</span>
          <ArrowRight className="size-3.5" />
        </button>
      </header>
      <main className="mx-auto max-w-5xl space-y-6 p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Workspace Overview</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Live starter workspace ready for AI iteration and Design System binding.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-4">
          {metrics.map((m) => {
            const Icon = m.icon;
            return (
              <div key={m.label} className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>{m.label}</span>
                  <Icon className="size-4 text-zinc-400" />
                </div>
                <div className="mt-3 text-3xl font-semibold tabular-nums">{m.value}</div>
              </div>
            );
          })}
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs">
          <div className="text-sm font-semibold">Recent Releases</div>
          <div className="mt-3 divide-y divide-zinc-100 text-sm">
            {["v2.4.0 · Navigation shell refresh", "v2.3.1 · Billing checkout fixes"].map((item) => (
              <div key={item} className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 text-emerald-600" />
                  <span>{item}</span>
                </span>
                <span className="font-mono text-xs text-zinc-400">Production</span>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
`;

  const mobileTsx = `import { useRouter } from "@murasaki/runtime";
import { ArrowLeft, CheckCircle2 } from "lucide-react";

const APP_TITLE = ${safeTitle};

export function MobileSummaryPage() {
  const router = useRouter();
  return (
    <div
      className="min-h-screen bg-white p-5 text-zinc-900"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
        <button
          type="button"
          onClick={() => router.push("desktop-overview")}
          className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600"
        >
          <ArrowLeft className="size-3.5" />
          <span>Overview</span>
        </button>
        <span className="text-xs font-semibold">{APP_TITLE}</span>
      </div>
      <div className="mt-5 space-y-4">
        <div className="rounded-2xl bg-zinc-950 p-5 text-white">
          <div className="text-xs text-zinc-400">Deployment Health</div>
          <div className="mt-2 text-3xl font-semibold tabular-nums">99.94%</div>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-semibold text-zinc-500 uppercase">Status</div>
          {["API Gateway · Healthy", "Realtime Workers · Healthy"].map((row) => (
            <div
              key={row}
              className="flex items-center gap-2.5 rounded-xl border border-zinc-200 px-3.5 py-3 text-sm"
            >
              <CheckCircle2 className="size-4 text-emerald-600" />
              <span>{row}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
`;

  const canvas: CanvasDocument = {
    schemaVersion: "1",
    activePage: "overview",
    pages: [{ id: "overview", name: "App Screens", appId: "main" }],
    groups: {},
    frames: {
      "desktop-overview": {
        page: "overview",
        appId: "main",
        title: "Desktop · Overview",
        file: "apps/main/src/pages/OverviewPage.tsx",
        export: "OverviewPage",
        x: 0,
        y: 0,
        w: 1440,
        h: 900,
      },
      "mobile-summary": {
        page: "overview",
        appId: "main",
        title: "Mobile · Companion",
        file: "apps/main/src/pages/MobileSummaryPage.tsx",
        export: "MobileSummaryPage",
        x: 1520,
        y: 0,
        w: 393,
        h: 852,
      },
    },
    edges: [
      {
        id: "e-overview-mobile",
        page: "overview",
        from: "desktop-overview",
        to: "mobile-summary",
        label: "Mobile view",
      },
    ],
    notes: {},
  };

  return {
    canvas,
    files: {
      "apps/main/src/pages/OverviewPage.tsx": overviewTsx,
      "apps/main/src/pages/MobileSummaryPage.tsx": mobileTsx,
      "apps/main/src/App.tsx": `import { OverviewPage } from "./pages/OverviewPage";\n\nexport function App() {\n  return <OverviewPage />;\n}\n`,
    },
  };
}

function createPresetApp(
  name: string,
  designSystemIds: string[],
): {
  id: string;
  name: string;
  targets: TargetPlatform[];
  designSystems: string[];
} {
  return {
    id: "main",
    name,
    targets: ["web-desktop"],
    designSystems: designSystemIds,
  };
}

/**
 * Write the unified single blank Workspace starter (or a curated Preset) into a fresh sandbox.
 */
export async function writeStarterWorkspace(
  sandboxDir: string,
  input: StarterWorkspaceInput,
): Promise<void> {
  const templateKind = input.template ?? "blank";
  const designSystemIds = input.designSystems.map((r) => r.id);

  let canvas: CanvasDocument;
  let flows: PresentationFlowsDocument = createInitialFlowsJson();
  let files: Record<string, string> = {};
  let apps: WorkspaceManifest["apps"] = [];

  if (templateKind === "pitch-deck") {
    const bundle = createPitchDeckFiles(input.name);
    canvas = bundle.canvas;
    files = bundle.files;
    apps = [createPresetApp(input.name || "Pitch Deck", designSystemIds)];
  } else if (templateKind === "event-poster") {
    const bundle = createEventPosterFiles(input.name);
    canvas = bundle.canvas;
    files = bundle.files;
    apps = [createPresetApp(input.name || "Event Poster", designSystemIds)];
  } else if (templateKind === "saas-app") {
    const bundle = createSaasAppFiles(input.name);
    canvas = bundle.canvas;
    flows = createSaasAppFlowsJson();
    files = bundle.files;
    apps = [
      {
        id: "main",
        name: input.name || "SaaS App",
        targets: ["web-desktop", "ios-mobile"] as TargetPlatform[],
        designSystems: designSystemIds,
      },
    ];
  } else {
    canvas = createBlankCanvasJson();
    apps = [];
  }

  const manifest: WorkspaceManifest = {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt: input.createdAt,
    runtime: "murasaki-ui-sdk",
    designSystems: input.designSystems,
    apps,
  };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "workspace.json"), manifest),
    writeJsonAtomic(path.join(sandboxDir, "package.json"), createWorkspacePackageJson(input.id)),
    writeFileAtomic(path.join(sandboxDir, ".gitignore"), createWorkspaceGitignore()),
    writeJsonAtomic(path.join(sandboxDir, "tsconfig.json"), createTsConfig()),
    writeJsonAtomic(path.join(sandboxDir, "canvas.json"), canvas),
    writeJsonAtomic(path.join(sandboxDir, "flows.json"), flows),
    writeFileAtomic(path.join(sandboxDir, "apps", ".gitkeep"), ""),
    writeFileAtomic(path.join(sandboxDir, "packages", ".gitkeep"), ""),
    writeFileAtomic(path.join(sandboxDir, "design-systems", ".gitkeep"), ""),
    ...Object.entries(files).map(([rel, content]) =>
      writeFileAtomic(path.join(sandboxDir, rel), content),
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Starter local DesignSystem
// ---------------------------------------------------------------------------

export function createStarterManifest(input: {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}): DesignSystemManifest {
  return {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt: input.createdAt,
  };
}

function createStarterFoundation(): Foundation {
  return {
    principles: [
      {
        id: "clarity-first",
        title: "清晰优先于装饰",
        statement: "优先通过字阶、留白与对齐建立视觉层次，避免多余的边框、阴影与装饰渐变。",
        priority: 1,
        example: "卡片与数据区优先用留白和微弱底色区分，而非层层嵌套描边。",
      },
      {
        id: "predictable-semantics",
        title: "一致的交互语义",
        statement: "相同视觉形态在不同页面必须传达一致的交互预期：按钮触发动作，链接负责导航。",
        priority: 2,
      },
    ],
    productGoals: [
      "在持续迭代中保持清晰的视觉秩序与跨页连贯性。",
      "让设计语言、纯 UI 组件与工程实现保持单一事实来源。",
    ],
    toneOfVoice: "克制、直接、面向行动，不堆砌空泛形容词。",
    surfaceMode: "operate",
    strictness: "balanced",
    dials: { variance: 3, motion: 2, density: 3 },
    layoutFramework: {
      shell: "sidebar-top-header",
      gridColumns: 12,
      density: "comfortable",
      headerPattern: "page-title-breadcrumb-primary-actions",
    },
  };
}

function createStarterPerceptualPatterns(): PerceptualPatterns {
  return {
    signaturePatterns: [
      "以克制的中性纸面底色为主，仅在核心主操作使用高辨识度强调色",
      "清晰的排版字阶对比与 4/8pt 间距韵律",
    ],
    antiPatterns: [
      "禁止使用无意义的蓝紫渐变、发光阴影和卡片套卡片",
      "禁止使用 Lorem ipsum 或 John Doe / Sarah Chen 等假占位文案",
    ],
    colorRatio: [
      { role: "中性底面与留白", proportion: "80%", guidance: "画布背景与卡片表面保持呼吸感" },
      { role: "文字与结构线", proportion: "15%", guidance: "高对比主文与柔和次级说明" },
      { role: "品牌强调色", proportion: "5%", guidance: "严格保留给主行动召唤与选中态" },
    ],
    interactionStates: [
      { state: "Hover", rule: "轻微降低不透明度或提亮表层，不做夸张位移动画" },
      { state: "Focus", rule: "清晰的 2px 强调色焦点环，保证键盘可达性" },
      { state: "Selected", rule: "使用强调色描边或浅色底面明确标识当前选中项" },
    ],
    motionFeel: "干脆克制（150–220ms ease-out），服务于空间反馈，不做夸张弹跳。",
    signatureMoments: [],
  };
}

function createStarterTokens(): DtcgTokenGroup {
  return {
    primitive: {
      color: {
        slate50: { $type: "color", $value: "#f8fafc" },
        slate100: { $type: "color", $value: "#f1f5f9" },
        slate200: { $type: "color", $value: "#e2e8f0" },
        slate300: { $type: "color", $value: "#cbd5e1" },
        slate500: { $type: "color", $value: "#64748b" },
        slate900: { $type: "color", $value: "#0f172a" },
        blue600: { $type: "color", $value: "#2563eb" },
        blue700: { $type: "color", $value: "#1d4ed8" },
        emerald600: { $type: "color", $value: "#16a34a" },
        amber600: { $type: "color", $value: "#d97706" },
        red600: { $type: "color", $value: "#dc2626" },
        white: { $type: "color", $value: "#ffffff" },
      },
      font: {
        sans: {
          $type: "fontFamily",
          $value: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
        },
        mono: {
          $type: "fontFamily",
          $value: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        },
      },
      fontSize: {
        xs: { $type: "dimension", $value: "12px" },
        sm: { $type: "dimension", $value: "13px" },
        base: { $type: "dimension", $value: "14px" },
        lg: { $type: "dimension", $value: "16px" },
        xl: { $type: "dimension", $value: "20px" },
      },
      space: {
        "0_5": { $type: "dimension", $value: "2px" },
        1: { $type: "dimension", $value: "4px" },
        "1_5": { $type: "dimension", $value: "6px" },
        2: { $type: "dimension", $value: "8px" },
        3: { $type: "dimension", $value: "12px" },
        4: { $type: "dimension", $value: "16px" },
        6: { $type: "dimension", $value: "24px" },
      },
      radius: {
        sm: { $type: "borderRadius", $value: "5px" },
        md: { $type: "borderRadius", $value: "7px" },
        lg: { $type: "borderRadius", $value: "10px" },
      },
      shadow: {
        card: {
          $type: "shadow",
          $value: "0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 1px 2px 0 rgba(0, 0, 0, 0.05)",
        },
        popover: {
          $type: "shadow",
          $value: "0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 8px 24px -6px rgba(0, 0, 0, 0.14)",
        },
      },
      duration: {
        instant: { $type: "duration", $value: "120ms" },
        quick: { $type: "duration", $value: "160ms" },
        standard: { $type: "duration", $value: "220ms" },
      },
    },
    semantic: {
      bg: {
        canvas: { $type: "color", $value: "{primitive.color.slate50}" },
        surface: { $type: "color", $value: "{primitive.color.white}" },
        subtle: { $type: "color", $value: "{primitive.color.slate100}" },
      },
      text: {
        primary: { $type: "color", $value: "{primitive.color.slate900}" },
        muted: { $type: "color", $value: "{primitive.color.slate500}" },
        onAccent: { $type: "color", $value: "{primitive.color.white}" },
      },
      border: {
        default: { $type: "color", $value: "{primitive.color.slate200}" },
        strong: { $type: "color", $value: "{primitive.color.slate300}" },
      },
      accent: {
        primary: { $type: "color", $value: "{primitive.color.blue600}" },
        primaryHover: { $type: "color", $value: "{primitive.color.blue700}" },
      },
      status: {
        success: { $type: "color", $value: "{primitive.color.emerald600}" },
        warning: { $type: "color", $value: "{primitive.color.amber600}" },
        danger: { $type: "color", $value: "{primitive.color.red600}" },
      },
    },
    component: {
      button: {
        radius: { $type: "borderRadius", $value: "{primitive.radius.md}" },
        paddingX: { $type: "dimension", $value: "{primitive.space.4}" },
        paddingY: { $type: "dimension", $value: "{primitive.space.2}" },
      },
    },
  };
}

function createStarterButtonAsset() {
  return {
    id: "button",
    name: "Button",
    category: "Buttons",
    description: "Primary interactive trigger for mutations, confirmations, and dialog actions.",
    sourceFile: "code/react/Button.tsx",
    specimen: { file: "code/react/Button.specimen.tsx", export: "ButtonSpecimen" },
    props: [
      {
        name: "variant",
        type: '"primary" | "secondary" | "ghost" | "destructive"',
        default: '"primary"',
        description: "Visual hierarchy of the action.",
      },
    ],
    usage: {
      whenToUse: [
        "Triggering a form submission, record mutation, or opening a creation/edit workflow.",
      ],
      whenNotToUse: ["Pure route navigation without state mutation."],
      instead: [],
    },
    motion: [],
    responsive: [],
    keyboard: ["Enter / Space: Activate the button"],
    a11y: ["Built on native button semantics for focus and keyboard activation."],
    related: [],
  };
}

function createStarterButtonTsx(): string {
  return `import { Button as UiButton } from "@ui-sdk/react/button";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "destructive";
  children?: ReactNode;
}

export function Button({ variant = "primary", children = "Button", ...rest }: ButtonProps) {
  return (
    <UiButton
      data-murasaki-component="button"
      data-variant={variant}
      style={{ borderRadius: "var(--component-button-radius)" }}
      {...rest}
    >
      {children}
    </UiButton>
  );
}
`;
}

function createStarterButtonSpecimenTsx(): string {
  return `import { Button } from "./Button";

export function ButtonSpecimen() {
  return (
    <div className="flex flex-wrap items-center gap-2.5 p-6">
      <Button variant="primary">Save changes</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="destructive">Delete</Button>
    </div>
  );
}
`;
}

/**
 * Write a minimal progressive DesignSystem starter into `<workspace>/design-systems/<dsId>/`.
 */
export async function writeStarterLocalDesignSystem(
  targetDsDir: string,
  input: { id: string; name: string; description: string; createdAt?: string },
): Promise<void> {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const manifest = createStarterManifest({
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt,
  });
  const foundation = createStarterFoundation();
  const perceptual = createStarterPerceptualPatterns();
  const tokens = createStarterTokens();
  const button = createStarterButtonAsset();

  await Promise.all([
    writeJsonAtomic(path.join(targetDsDir, "ds.json"), manifest),
    writeJsonAtomic(path.join(targetDsDir, "foundation", "foundation.json"), foundation),
    writeJsonAtomic(path.join(targetDsDir, "foundation", "perceptual.json"), perceptual),
    writeFileAtomic(
      path.join(targetDsDir, "foundation", "principles.md"),
      `# ${input.name} — Foundation Principles\n\n1. Clarity over decoration.\n2. Predictable semantics.\n`,
    ),
    writeJsonAtomic(path.join(targetDsDir, "tokens", "tokens.dtcg.json"), tokens),
    writeJsonAtomic(path.join(targetDsDir, "components", "button.component.json"), button),
    writeFileAtomic(
      path.join(targetDsDir, "code", "react", "Button.tsx"),
      createStarterButtonTsx(),
    ),
    writeFileAtomic(
      path.join(targetDsDir, "code", "react", "Button.specimen.tsx"),
      createStarterButtonSpecimenTsx(),
    ),
    writeJsonAtomic(path.join(targetDsDir, "patterns", "index.json"), { patterns: [] }),
    writeJsonAtomic(path.join(targetDsDir, "exemplars", "index.json"), { exemplars: [] }),
    writeJsonAtomic(path.join(targetDsDir, "motions", "index.json"), { motions: [] }),
    writeJsonAtomic(path.join(targetDsDir, "ddr", "index.json"), { ddrs: [] }),
    writeJsonAtomic(path.join(targetDsDir, "shared-language", "glossary.json"), { terms: [] }),
    writeJsonAtomic(path.join(targetDsDir, "shared-language", "experiments.json"), {
      experiments: [],
    }),
  ]);
}
