import path from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type { CanvasDocument, TargetPlatform } from "../schemas/canvas.js";
import type {
  AppConfig,
  DesignSystemRef,
  PresentationFlowsDocument,
  ProjectManifest,
} from "../schemas/project.js";

export type ProjectTemplateId = "blank" | "pitch-deck" | "event-poster" | "saas-app";

export interface ProjectTemplateMeta {
  id: Exclude<ProjectTemplateId, "blank">;
  category: "deck" | "poster" | "app";
  frameCount: number;
  aspectLabel: string;
  previewColors: [string, string, string];
}

export const PROJECT_TEMPLATES: ProjectTemplateMeta[] = [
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

export interface StarterProjectInput {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  designSystems: DesignSystemRef[];
  template?: ProjectTemplateId;
}

export function createProjectPackageJson(id: string): unknown {
  return {
    name: `murasaki-project-${id}`,
    version: "0.1.0",
    private: true,
    type: "module",
    murasaki: {
      runtime: "murasaki-ui-sdk",
      zeroNodeModules: true,
    },
  };
}

function createProjectGitignore(): string {
  return [
    "node_modules",
    "dist/",
    ".murasaki/dist/",
    ".murasaki/.entries/",
    ".claude/",
    ".agents/",
    ".codex/",
    ".gemini/",
    ".cursor/",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".DS_Store",
    "*.tsbuildinfo",
    "",
  ].join("\n");
}

function createTsConfig(): unknown {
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

function createHomePageTsx(projectName: string, primaryDsId?: string): string {
  const safeName = JSON.stringify(projectName);
  void primaryDsId;
  return `export function HomePage() {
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
`;
}

function createInitialCanvasJson(): CanvasDocument {
  return {
    schemaVersion: "1",
    activePage: "overview",
    pages: [{ id: "overview", name: "Overview", appId: "main" }],
    groups: {},
    frames: {},
    edges: [],
    notes: {},
  };
}

function createInitialFlowsJson(): PresentationFlowsDocument {
  return {
    schemaVersion: "1",
    flows: [],
  };
}

function createAppTsx(): string {
  return `import { HomePage } from "./pages/HomePage";

export function App() {
  return <HomePage />;
}
`;
}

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

export function createAppStarterFiles(appName: string): Record<string, string> {
  return {
    "src/pages/HomePage.tsx": createHomePageTsx(appName),
    "src/App.tsx": createAppTsx(),
  };
}

/**
 * Write a clean zero-node_modules Murasaki Monorepo workspace powered by the pre-bundled @ui-sdk runtime.
 */
export async function writeStarterProject(
  sandboxDir: string,
  input: StarterProjectInput,
): Promise<void> {
  const templateKind = input.template ?? "blank";
  const defaultTargets: TargetPlatform[] =
    templateKind === "pitch-deck" || templateKind === "event-poster"
      ? ["responsive"]
      : templateKind === "saas-app"
        ? ["web-desktop", "ios-mobile"]
        : ["web-desktop"];

  const defaultApp: AppConfig = {
    id: "main",
    name: input.name || "Main App",
    targets: defaultTargets,
    designSystems: input.designSystems.map((r) => r.id),
  };

  const manifest: ProjectManifest = {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt: input.createdAt,
    runtime: "murasaki-ui-sdk",
    designSystems: input.designSystems,
    apps: [defaultApp],
  };

  const emptyDdr = { ddrs: [] };

  const templateBundle =
    templateKind === "pitch-deck"
      ? createPitchDeckFiles(input.name)
      : templateKind === "event-poster"
        ? createEventPosterFiles(input.name)
        : templateKind === "saas-app"
          ? createSaasAppFiles(input.name)
          : {
              canvas: createInitialCanvasJson(),
              files: {
                "apps/main/src/pages/HomePage.tsx": createHomePageTsx(input.name),
                "apps/main/src/App.tsx": createAppTsx(),
              },
            };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "workspace.json"), manifest),
    writeJsonAtomic(path.join(sandboxDir, "package.json"), createProjectPackageJson(input.id)),
    writeFileAtomic(path.join(sandboxDir, ".gitignore"), createProjectGitignore()),
    writeJsonAtomic(path.join(sandboxDir, "tsconfig.json"), createTsConfig()),
    writeJsonAtomic(path.join(sandboxDir, "canvas.json"), templateBundle.canvas),
    writeJsonAtomic(path.join(sandboxDir, "flows.json"), createInitialFlowsJson()),
    writeFileAtomic(path.join(sandboxDir, "packages", ".gitkeep"), ""),
    ...Object.entries(templateBundle.files).map(([rel, content]) =>
      writeFileAtomic(path.join(sandboxDir, rel), content),
    ),
    writeJsonAtomic(path.join(sandboxDir, ".murasaki", "ddr.json"), emptyDdr),
  ]);
}
