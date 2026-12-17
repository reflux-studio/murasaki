import { createAgent } from "@ui-sdk/react/agent";
import {
  type AnchorHTMLAttributes,
  Component,
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { createRoot } from "react-dom/client";

export type MurasakiRenderMode = "canvas" | "component" | "present" | "standalone";

export interface MurasakiRouterNavigateIntent {
  to: string;
  props?: Record<string, unknown>;
  timestamp: number;
}

export interface MurasakiRouterValue {
  mode: MurasakiRenderMode;
  currentFile: string;
  push: (to: string, props?: Record<string, unknown>) => void;
  replace: (to: string, props?: Record<string, unknown>) => void;
  back: () => void;
  lastIntent: MurasakiRouterNavigateIntent | null;
}

export interface MurasakiMountOptions {
  file: string;
  exportName?: string;
  mode?: MurasakiRenderMode;
  props?: Record<string, unknown>;
  label?: string;
  liveReload?: boolean;
  serverVersion?: number;
  basePrefix?: string;
  moduleUrl?: string;
}

declare global {
  interface Window {
    __MURASAKI_AGENT__?: ReturnType<typeof createAgent>;
    __MURASAKI_ROUTES__?: Record<string, string>;
  }
}

function ensureAgentInitialized() {
  if (typeof window !== "undefined" && !window.__MURASAKI_AGENT__) {
    window.__MURASAKI_AGENT__ = createAgent();
  }
}

ensureAgentInitialized();

function postToHost(payload: Record<string, unknown>) {
  try {
    if (typeof window !== "undefined" && window.parent && window.parent !== window) {
      window.parent.postMessage({ source: "murasaki-preview", ...payload }, "*");
    }
  } catch {
    // Ignore detached parent frame errors
  }
}

const MurasakiRouterContext = createContext<MurasakiRouterValue>({
  mode: "canvas",
  currentFile: "",
  push: () => undefined,
  replace: () => undefined,
  back: () => undefined,
  lastIntent: null,
});

export function useRouter(): MurasakiRouterValue {
  return useContext(MurasakiRouterContext);
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  to: string;
  props?: Record<string, unknown>;
  replace?: boolean;
  children?: ReactNode;
}

export function Link({ to, props, replace = false, onClick, children, ...rest }: LinkProps) {
  const router = useRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (replace) {
      router.replace(to, props);
    } else {
      router.push(to, props);
    }
  };

  return (
    <a href={`#${encodeURIComponent(to)}`} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}

interface ErrorBoundaryProps {
  file: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class StageErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error) {
    postToHost({
      type: "render-error",
      file: this.props.file,
      error: error.message || String(error),
    });
  }

  override render() {
    if (this.state.error) {
      return <InlineErrorCard file={this.props.file} error={this.state.error} />;
    }
    return this.props.children;
  }
}

function InlineErrorCard({ file, error }: { file: string; error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : null;

  return (
    <div
      data-murasaki-error="true"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "var(--semantic-bg-canvas, #faf9f7)",
        color: "var(--semantic-text-primary, #1a1917)",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 480,
          borderRadius: 12,
          border: "1px solid #fecaca",
          background: "#ffffff",
          padding: 20,
          boxShadow: "0 4px 16px rgba(0, 0, 0, 0.05)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "#b91c1c" }}>
            页面渲染异常 / Render Error
          </span>
          <span
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 11,
              color: "#64748b",
            }}
          >
            {file}
          </span>
        </div>
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 8,
            background: "#fef2f2",
            color: "#991b1b",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: 11.5,
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            maxHeight: 200,
            overflow: "auto",
          }}
        >
          {message}
          {stack && !stack.includes(message) ? `\n${stack}` : ""}
        </pre>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            onClick={() =>
              postToHost({
                type: "request-agent-fix",
                file,
                error: message,
              })
            }
            style={{
              height: 32,
              padding: "0 12px",
              borderRadius: 7,
              border: "1px solid #dc2626",
              background: "#dc2626",
              color: "#ffffff",
              fontSize: 12,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            让 Agent 修复 / Fix with Agent
          </button>
        </div>
      </div>
    </div>
  );
}

function readUrlProps(fallback?: Record<string, unknown>): Record<string, unknown> {
  if (typeof window === "undefined") return fallback ? { ...fallback } : {};
  try {
    const raw = new URLSearchParams(window.location.search).get("props");
    if (!raw) return fallback ? { ...fallback } : {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...(fallback ?? {}), ...(parsed as Record<string, unknown>) };
    }
  } catch {
    // Ignore malformed props query parameter
  }
  return fallback ? { ...fallback } : {};
}

function resolveModuleExport(
  mod: Record<string, unknown>,
  exportName?: string,
): { Component: React.ComponentType<Record<string, unknown>>; resolvedName: string } {
  if (exportName) {
    if (exportName === "default") {
      if (typeof mod.default === "function" || (mod.default && typeof mod.default === "object")) {
        return {
          Component: mod.default as React.ComponentType<Record<string, unknown>>,
          resolvedName: "default",
        };
      }
      throw new Error(`Module does not have a default export.`);
    }
    const candidate = mod[exportName];
    if (typeof candidate === "function" || (candidate && typeof candidate === "object")) {
      return {
        Component: candidate as React.ComponentType<Record<string, unknown>>,
        resolvedName: exportName,
      };
    }
    const available = Object.keys(mod).filter((k) => !k.startsWith("__"));
    throw new Error(
      `No matching export "${exportName}". Available exports: ${available.length > 0 ? available.join(", ") : "(none)"}.`,
    );
  }

  if (typeof mod.default === "function" || (mod.default && typeof mod.default === "object")) {
    return {
      Component: mod.default as React.ComponentType<Record<string, unknown>>,
      resolvedName: "default",
    };
  }

  const pascalKey = Object.keys(mod).find(
    (key) => /^[A-Z]/.test(key) && typeof mod[key] === "function",
  );
  if (pascalKey) {
    return {
      Component: mod[pascalKey] as React.ComponentType<Record<string, unknown>>,
      resolvedName: pascalKey,
    };
  }

  throw new Error("No React component export found in module.");
}

function navigateStandalone(to: string, props?: Record<string, unknown>, replace = false) {
  const routes = typeof window !== "undefined" ? window.__MURASAKI_ROUTES__ : undefined;
  const mapped = routes?.[to] ?? routes?.[to.replace(/^\/+/, "")];
  if (!mapped) return;
  const url = new URL(mapped, window.location.href);
  if (props && Object.keys(props).length > 0) {
    url.searchParams.set("props", JSON.stringify(props));
  }
  if (replace) {
    window.location.replace(url.toString());
  } else {
    window.location.href = url.toString();
  }
}

interface StageHostProps {
  Target: React.ComponentType<Record<string, unknown>>;
  resolvedName: string;
  file: string;
  initialMode: MurasakiRenderMode;
  initialProps: Record<string, unknown>;
  label?: string;
}

function StageHost({
  Target,
  resolvedName,
  file,
  initialMode,
  initialProps,
  label,
}: StageHostProps) {
  const [liveProps, setLiveProps] = useState<Record<string, unknown>>(initialProps);
  const [mode, setMode] = useState<MurasakiRenderMode>(initialMode);
  const [lastIntent, setLastIntent] = useState<MurasakiRouterNavigateIntent | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== "object" || msg.source !== "murasaki-host") return;
      if (msg.type === "set-props" && msg.props && typeof msg.props === "object") {
        setLiveProps({ ...(msg.props as Record<string, unknown>) });
      } else if (
        msg.type === "set-mode" &&
        (msg.mode === "canvas" ||
          msg.mode === "component" ||
          msg.mode === "present" ||
          msg.mode === "standalone")
      ) {
        setMode(msg.mode);
      } else if (msg.type === "css-reload") {
        const link = document.querySelector<HTMLLinkElement>(
          'link[rel="stylesheet"][href*="/__murasaki/styles.css"]',
        );
        if (link) {
          const cleanUrl = link.href.split("?")[0] ?? link.href;
          link.href = `${cleanUrl}?t=${Date.now()}`;
        }
      }
    };
    window.addEventListener("message", onMessage);
    postToHost({ type: "stage-ready", file, mode });
    return () => window.removeEventListener("message", onMessage);
  }, [file, mode]);

  const performNavigate = useCallback(
    (to: string, props: Record<string, unknown> | undefined, replace: boolean) => {
      const intent: MurasakiRouterNavigateIntent = { to, props, timestamp: Date.now() };
      setLastIntent(intent);
      if (mode === "present") {
        postToHost({ type: "navigate", to, props, replace });
        return;
      }
      if (mode === "standalone") {
        navigateStandalone(to, props, replace);
        return;
      }
      postToHost({ type: "navigate-intent", to, props, fromFile: file });
    },
    [file, mode],
  );

  const routerValue = useMemo<MurasakiRouterValue>(
    () => ({
      mode,
      currentFile: file,
      push: (to, props) => performNavigate(to, props, false),
      replace: (to, props) => performNavigate(to, props, true),
      back: () => {
        if (mode === "present") {
          postToHost({ type: "navigate-back" });
        } else if (mode === "standalone") {
          window.history.back();
        } else {
          postToHost({ type: "navigate-intent", to: "__back__", fromFile: file });
        }
      },
      lastIntent,
    }),
    [file, lastIntent, mode, performNavigate],
  );

  const isDemoWrapper = /(?:Preview|Demo|Example|Gallery|Specimen)$/.test(resolvedName);
  const skipAutoLabel =
    isDemoWrapper ||
    /^(?:Input|Textarea|Separator|Skeleton|Progress|Slider|Switch|Checkbox|Calendar|Chart|Avatar|ScrollArea)$/.test(
      resolvedName,
    ) ||
    Object.hasOwn(liveProps, "children") ||
    Object.hasOwn(liveProps, "placeholder") ||
    Object.hasOwn(liveProps, "type") ||
    Object.hasOwn(liveProps, "value") ||
    Object.hasOwn(liveProps, "defaultValue") ||
    Object.hasOwn(liveProps, "checked") ||
    Object.hasOwn(liveProps, "defaultChecked") ||
    Object.hasOwn(liveProps, "orientation");
  const renderedElement =
    mode === "component" && !skipAutoLabel && label ? (
      <Target {...liveProps}>{label}</Target>
    ) : (
      <Target {...liveProps} />
    );

  const content = (
    <MurasakiRouterContext.Provider value={routerValue}>
      <StageErrorBoundary key={JSON.stringify(liveProps)} file={file}>
        {renderedElement}
      </StageErrorBoundary>
      {mode === "component" && lastIntent && (
        <div
          style={{
            position: "fixed",
            bottom: 12,
            right: 12,
            borderRadius: 8,
            border: "1px solid var(--semantic-border-default, #e2e8f0)",
            background: "var(--semantic-bg-surface, #ffffff)",
            color: "var(--semantic-text-primary, #0f172a)",
            padding: "5px 10px",
            fontSize: 11,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            boxShadow: "0 2px 8px rgba(0, 0, 0, 0.08)",
          }}
        >
          router.push(&quot;{lastIntent.to}&quot;)
        </div>
      )}
    </MurasakiRouterContext.Provider>
  );

  if (mode === "component") {
    return (
      <div
        style={{
          minHeight: "100vh",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          background: "var(--semantic-bg-canvas, var(--semantic-background, #faf9f7))",
          color: "var(--semantic-text-primary, var(--semantic-foreground, #0f172a))",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          boxSizing: "border-box",
        }}
      >
        {content}
      </div>
    );
  }

  return content;
}

function installLiveReload(serverVersion = 0, basePrefix = "") {
  if (typeof window === "undefined") return;
  if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return;

  const prefix = basePrefix.replace(/\/+$/, "");
  let es: EventSource | null = null;
  const connect = () => {
    try {
      es = new EventSource(
        `${prefix}/__murasaki/events?since=${encodeURIComponent(String(serverVersion))}`,
      );
      es.addEventListener("change", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as {
            kind?: string;
            file?: string;
          };
          if (data.kind === "css") {
            const link = document.querySelector<HTMLLinkElement>(
              'link[rel="stylesheet"][href*="/__murasaki/styles.css"]',
            );
            if (link) {
              link.href = `${prefix}/__murasaki/styles.css?t=${Date.now()}`;
              return;
            }
          }
          window.location.reload();
        } catch {
          window.location.reload();
        }
      });
    } catch {
      // Ignore SSE errors in restricted contexts
    }
  };

  if (typeof window !== "undefined") {
    const closeActiveEventSource = () => {
      try {
        es?.close();
      } catch {
        // Ignore close errors during unload
      }
    };
    window.addEventListener("pagehide", closeActiveEventSource, { once: true });
    window.addEventListener("beforeunload", closeActiveEventSource, { once: true });
  }

  if (document.readyState === "complete") {
    window.setTimeout(connect, 450);
  } else {
    window.addEventListener("load", () => window.setTimeout(connect, 450), { once: true });
  }
}

function toModuleSpecifier(file: string, basePrefix = "", moduleUrl?: string): string {
  if (moduleUrl) return moduleUrl;
  const prefix = basePrefix.replace(/\/+$/, "");
  const clean = file.replace(/^\/+/, "");
  if (clean.startsWith("__murasaki/module/")) {
    return `${prefix}/${clean}`;
  }
  return `${prefix}/__murasaki/module/${clean}`;
}

export async function mount(options: MurasakiMountOptions): Promise<void> {
  ensureAgentInitialized();
  const rootEl = document.getElementById("root");
  if (!rootEl) return;

  const root = createRoot(rootEl);
  const mode: MurasakiRenderMode =
    options.mode ??
    (window.parent === window && window.__MURASAKI_ROUTES__ ? "standalone" : "canvas");
  const initialProps = readUrlProps(options.props);

  // Inside embedded Workbench iframes (Unified Canvas, Focused Preview / Present Modal), the host
  // manages ONE shared SSE EventSource and coordinates reloads, avoiding Chromium's 6-socket cap.
  const isEmbeddedIframe = typeof window !== "undefined" && window.parent !== window;
  if (options.liveReload !== false && !isEmbeddedIframe) {
    installLiveReload(options.serverVersion ?? 0, options.basePrefix ?? "");
  }

  try {
    const mod = (await import(
      toModuleSpecifier(options.file, options.basePrefix ?? "", options.moduleUrl)
    )) as Record<string, unknown>;
    const { Component: Target, resolvedName } = resolveModuleExport(mod, options.exportName);
    root.render(
      <StageHost
        Target={Target}
        resolvedName={resolvedName}
        file={options.file}
        initialMode={mode}
        initialProps={initialProps}
        label={options.label}
      />,
    );
  } catch (error) {
    postToHost({
      type: "render-error",
      file: options.file,
      error: error instanceof Error ? error.message : String(error),
    });
    root.render(<InlineErrorCard file={options.file} error={error} />);
  }
}

export function mountDirect(
  Target: React.ComponentType<Record<string, unknown>>,
  options: Omit<MurasakiMountOptions, "exportName"> & { resolvedName?: string },
): void {
  ensureAgentInitialized();
  const rootEl = document.getElementById("root");
  if (!rootEl) return;
  const root = createRoot(rootEl);
  const mode: MurasakiRenderMode =
    options.mode ?? (window.parent === window ? "standalone" : "canvas");
  const initialProps = readUrlProps(options.props);

  root.render(
    <StageHost
      Target={Target}
      resolvedName={options.resolvedName ?? Target.displayName ?? Target.name ?? "Component"}
      file={options.file}
      initialMode={mode}
      initialProps={initialProps}
      label={options.label}
    />,
  );
}
