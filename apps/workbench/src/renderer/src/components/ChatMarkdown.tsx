import { CheckIcon, CopyIcon } from "lucide-react";
import { isValidElement, type ReactNode, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

function extractTextContent(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextContent).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextContent(node.props.children);
  }
  return "";
}

function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const langMatch = /language-([^\s]+)/.exec(className ?? "");
  const lang = langMatch?.[1] ?? "";
  const rawCode = extractTextContent(children).replace(/\n$/, "");

  const handleCopy = () => {
    void navigator.clipboard?.writeText(rawCode).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border/80 bg-muted/45">
      <div className="flex h-7 items-center justify-between border-b border-border/60 bg-muted/60 px-2.5 text-[11px] text-muted-foreground">
        <span className="font-mono">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied ? <CheckIcon className="size-3 text-live" /> : <CopyIcon className="size-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-foreground">
        <code>{children}</code>
      </pre>
    </div>
  );
}

export function ChatMarkdown({ content, className }: { content: string; className?: string }) {
  if (!content.trim()) {
    return <span className="text-muted-foreground">…</span>;
  }

  return (
    <div
      data-chat-markdown
      className={cn(
        "min-w-0 break-words text-[13px] leading-[1.6] text-foreground [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-3.5 mb-1.5 text-[15px] font-semibold tracking-tight text-foreground">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3 mb-1.5 text-[14px] font-semibold tracking-tight text-foreground">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2.5 mb-1 text-[13.5px] font-semibold text-foreground">{children}</h3>
          ),
          p: ({ children }) => <p className="my-1.5 leading-[1.6]">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-4 marker:text-muted-foreground">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-4 marker:text-muted-foreground">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-[1.55]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-border/70" />,
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary underline underline-offset-2 hover:opacity-85"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-border/80">
              <table className="w-full border-collapse text-left text-[12px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-muted/60 font-medium">{children}</thead>,
          th: ({ children }) => (
            <th className="border-b border-border/70 px-2.5 py-1.5 text-foreground">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/50 px-2.5 py-1.5 text-foreground/90">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className: codeClassName, children }) => {
            const raw = extractTextContent(children);
            const isBlock = Boolean(codeClassName?.startsWith("language-")) || raw.includes("\n");
            if (isBlock) {
              return <CodeBlock className={codeClassName}>{children}</CodeBlock>;
            }
            return (
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground">
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
