import {
  BookOpenIcon,
  BotIcon,
  BoxIcon,
  GitBranchIcon,
  GitCompareIcon,
  HomeIcon,
  LayersIcon,
  MoonIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SquareIcon,
  SunIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  icon: ReactNode;
  run: () => void | Promise<void>;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    projects,
    designSystems,
    drafts,
    selectedProjectId,
    activeDraftId,
    servers,
    canvasDoc,
    sidebarOpen,
    settings,
    setActiveTab,
    setSidebarOpen,
    setSettingsOpen,
    setActiveCanvasPageId,
    openProjectWorkspace,
    openDesignSystemWorkspace,
    switchDraft,
    startServer,
    stopServer,
    runBaselineAudit,
    bootstrapAll,
    updateSettings,
  } = useWorkbenchStore();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeServer = servers.find(
    (s) => s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
  );

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: "nav-home",
        group: "Navigate",
        title: "Studio Home",
        subtitle: "Workspace gallery",
        icon: <HomeIcon className="size-3.5" />,
        run: () => setActiveTab("home"),
      },
      {
        id: "nav-canvas",
        group: "Navigate",
        title: "Infinite Canvas",
        shortcut: "1",
        icon: <LayersIcon className="size-3.5" />,
        run: () => setActiveTab("canvas"),
      },
      {
        id: "nav-ds",
        group: "Navigate",
        title: "Design System Spec",
        shortcut: "2",
        icon: <BookOpenIcon className="size-3.5" />,
        run: () => setActiveTab("design-system"),
      },
      {
        id: "nav-review",
        group: "Navigate",
        title: "Review & Diff",
        shortcut: "3",
        icon: <GitCompareIcon className="size-3.5" />,
        run: () => setActiveTab("review"),
      },
    ];

    for (const project of projects) {
      list.push({
        id: `project-${project.id}`,
        group: "Projects",
        title: project.name,
        subtitle: `${project.designSystem.id}@${project.designSystem.version}`,
        icon: <BoxIcon className="size-3.5" />,
        run: () => openProjectWorkspace(project.id),
      });
    }

    for (const draft of drafts) {
      list.push({
        id: `draft-${draft.id}`,
        group: "Drafts",
        title: draft.title || draft.id,
        subtitle: draft.id,
        icon: <GitBranchIcon className="size-3.5" />,
        run: async () => {
          await switchDraft(draft.id);
          setActiveTab("canvas");
        },
      });
    }

    for (const page of canvasDoc?.pages ?? []) {
      list.push({
        id: `canvas-page-${page.id}`,
        group: "Canvas Pages",
        title: page.name,
        subtitle: page.id,
        icon: <LayersIcon className="size-3.5" />,
        run: () => {
          setActiveCanvasPageId(page.id);
          setActiveTab("canvas");
        },
      });
    }

    for (const ds of designSystems) {
      list.push({
        id: `ds-${ds.id}`,
        group: "Design Systems",
        title: ds.name,
        subtitle: ds.currentVersion ? `v${ds.currentVersion}` : "unreleased",
        icon: <BookOpenIcon className="size-3.5" />,
        run: () => openDesignSystemWorkspace(ds.id),
      });
    }

    if (selectedProjectId) {
      list.push({
        id: "action-server",
        group: "Actions",
        title: activeServer ? "Stop Preview Dev Server" : "Start Preview Dev Server",
        subtitle: activeServer ? `localhost:${activeServer.port}` : (activeDraftId ?? "main"),
        icon: activeServer ? (
          <SquareIcon className="size-3.5" />
        ) : (
          <PlayIcon className="size-3.5" />
        ),
        run: () =>
          activeServer
            ? stopServer(activeDraftId ?? undefined)
            : startServer(activeDraftId ?? undefined),
      });
      list.push({
        id: "action-audit",
        group: "Actions",
        title: "Run Baseline Audit",
        subtitle: "Typecheck + token drift + DS Delta",
        icon: <ShieldCheckIcon className="size-3.5" />,
        run: () => runBaselineAudit(),
      });
    }

    list.push(
      {
        id: "action-agent",
        group: "Actions",
        title: sidebarOpen ? "Hide Agent Panel" : "Show Agent Panel",
        shortcut: "⌘\\",
        icon: <BotIcon className="size-3.5" />,
        run: () => setSidebarOpen(!sidebarOpen),
      },
      {
        id: "action-theme",
        group: "Actions",
        title: settings.theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme",
        icon:
          settings.theme === "dark" ? (
            <SunIcon className="size-3.5" />
          ) : (
            <MoonIcon className="size-3.5" />
          ),
        run: () => updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" }),
      },
      {
        id: "action-settings",
        group: "Actions",
        title: "Open Workbench Settings",
        shortcut: "⌘,",
        icon: <SettingsIcon className="size-3.5" />,
        run: () => setSettingsOpen(true),
      },
      {
        id: "action-refresh",
        group: "Actions",
        title: "Refresh Sandboxes",
        icon: <RefreshCwIcon className="size-3.5" />,
        run: () => bootstrapAll(),
      },
    );

    return list;
  }, [
    projects,
    drafts,
    canvasDoc,
    designSystems,
    selectedProjectId,
    activeDraftId,
    activeServer,
    sidebarOpen,
    settings.theme,
    setActiveTab,
    openProjectWorkspace,
    switchDraft,
    setActiveCanvasPageId,
    openDesignSystemWorkspace,
    stopServer,
    startServer,
    runBaselineAudit,
    setSidebarOpen,
    updateSettings,
    setSettingsOpen,
    bootstrapAll,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, PaletteItem[]>();
    for (const item of filtered) {
      const existing = map.get(item.group) ?? [];
      existing.push(item);
      map.set(item.group, existing);
    }
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery("");
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const execute = (item: PaletteItem | undefined) => {
    if (!item) return;
    setCommandPaletteOpen(false);
    void item.run();
  };

  let flatIdx = -1;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]">
      <button
        type="button"
        aria-label="Close command palette"
        onClick={() => setCommandPaletteOpen(false)}
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
      />
      <div
        role="dialog"
        aria-label="Command palette"
        className="relative z-10 flex w-[min(560px,calc(100vw-32px))] max-h-[64vh] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl"
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b px-4 text-muted-foreground">
          <SearchIcon className="size-4 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setCommandPaletteOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length > 0 ? (prev + 1) % filtered.length : 0,
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[selectedIndex]);
              }
            }}
            placeholder="Jump to project, draft, scene, or command…"
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Esc
          </kbd>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground">
              No matching results.
            </div>
          ) : (
            grouped.map(([group, groupItems]) => (
              <div key={group} className="mb-1">
                <div className="px-4 py-1.5 text-[11px] font-medium text-muted-foreground">
                  {group}
                </div>
                {groupItems.map((item) => {
                  flatIdx += 1;
                  const idx = flatIdx;
                  const active = idx === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => execute(item)}
                      className={cn(
                        "mx-1.5 flex h-9 w-[calc(100%-12px)] items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors",
                        active ? "bg-accent text-foreground" : "text-foreground/85",
                      )}
                    >
                      <span className="shrink-0 text-muted-foreground">{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      {item.subtitle && (
                        <span className="max-w-44 truncate font-mono text-[11px] text-muted-foreground">
                          {item.subtitle}
                        </span>
                      )}
                      {item.shortcut && (
                        <kbd className="rounded border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {item.shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex h-8 shrink-0 items-center justify-end gap-4 border-t px-4 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border px-1 font-mono text-[10px]">↑↓</kbd> Navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border px-1 font-mono text-[10px]">↵</kbd> Open
          </span>
        </div>
      </div>
    </div>
  );
}
