/**
 * CalloutBox — Jira-style info panels rendered from ```callout fences.
 *
 * Fence syntax (mirrors artifacts — type in the fence info string):
 *
 *   ```callout: warning
 *   This command is destructive!
 *   ```
 *
 * Supported types (with colour coding):
 *   note    → violet
 *   info    → blue
 *   warning → amber
 *   error   → red   (aliases: failed, fail, danger)
 *   passed  → green (aliases: success, ok)
 *
 * parseCalloutType returns null when the fence isn't a callout or the type
 * is unknown — the renderer then falls back to a plain code block.
 */
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import { Lightbulb, Info, AlertTriangle, XCircle, CheckCircle2, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type CalloutType = "note" | "info" | "warning" | "error" | "passed"

const CALLOUT_STYLES: Record<
  CalloutType,
  { icon: LucideIcon; label: string; box: string; iconColor: string }
> = {
  note: {
    icon: Lightbulb,
    label: "Note",
    box: "border-violet-500/30 bg-violet-500/10",
    iconColor: "text-violet-400",
  },
  info: {
    icon: Info,
    label: "Info",
    box: "border-sky-500/30 bg-sky-500/10",
    iconColor: "text-sky-400",
  },
  warning: {
    icon: AlertTriangle,
    label: "Warning",
    box: "border-amber-500/30 bg-amber-500/10",
    iconColor: "text-amber-400",
  },
  error: {
    icon: XCircle,
    label: "Error",
    box: "border-red-500/30 bg-red-500/10",
    iconColor: "text-red-400",
  },
  passed: {
    icon: CheckCircle2,
    label: "Passed",
    box: "border-emerald-500/30 bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
}

const CALL_OUT_ALIASES: Record<string, CalloutType> = {
  note: "note",
  info: "info",
  tip: "info",
  warning: "warning",
  warn: "warning",
  error: "error",
  failed: "error",
  fail: "error",
  danger: "error",
  passed: "passed",
  success: "passed",
  ok: "passed",
  pass: "passed",
}

/**
 * Parse a ```callout fence. react-markdown truncates the code element's
 * className to the first whitespace-delimited token (e.g. `language-callout:`),
 * so the type is read from that token (trailing colons stripped) and the
 * remaining info string lands in the hast node's `data.meta`.
 */
export function parseCalloutType(className?: string, meta?: unknown): CalloutType | null {
  const token = String(className || "")
    .replace(/^language-/, "")
    .replace(/[:;\s]+$/, "")
    .trim()
    .toLowerCase()
  if (token !== "callout") return null
  const type = String(meta || "").trim().toLowerCase()
  // No type given → default to note; unknown type → null (code block)
  return type ? (CALL_OUT_ALIASES[type] ?? null) : "note"
}

export default function CalloutBox({ type, children }: { type: CalloutType; children: string }) {
  const style = CALLOUT_STYLES[type]
  const Icon = style.icon
  return (
    <div className={cn("my-3 flex items-start gap-2.5 rounded-xl border px-4 py-3", style.box)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", style.iconColor)} />
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <span className={cn("mt-0.5 shrink-0 text-xs font-semibold uppercase tracking-wide", style.iconColor)}>
          {style.label}
        </span>
        <div className="min-w-0 flex-1 text-sm text-foreground/90">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
            rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
            components={{
              // Match the main renderer: links open in a new tab, and inline
              // code gets the same chip styling instead of prose's backticks.
              a: ({ href, children: linkChildren }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline decoration-primary/30 underline-offset-2 transition-colors hover:decoration-primary/70"
                >
                  {linkChildren}
                </a>
              ),
              code: ({ className, children: codeChildren }) => {
                const text = String(codeChildren ?? "").replace(/^`+/, "").replace(/`+$/, "")
                // Fenced block inside the callout body → styled <pre>; inline
                // code (no className) → chip, matching the main renderer.
                if (/language-/.test(className || "")) {
                  return (
                    <pre className="overflow-x-auto rounded-md border border-border/60 bg-muted/50 p-2 font-mono text-[0.9em] text-foreground/90">
                      <code>{text}</code>
                    </pre>
                  )
                }
                return (
                  <code className="rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[0.9em] font-mono text-foreground/90">
                    {text}
                  </code>
                )
              },
              // Tighten paragraph spacing so multi-line bodies don't balloon
              p: ({ children: pChildren }) => (
                <p className="my-1 first:mt-0 last:mb-0">{pChildren}</p>
              ),
            }}
          >
            {children}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  )
}
