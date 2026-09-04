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
import { Lightbulb, Info, AlertTriangle, XCircle, CheckCircle2, CornerDownRight, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import CitationChip from "./CitationChip"
import type { Source } from "@/lib/sources"

export type CalloutType = "note" | "info" | "warning" | "error" | "passed"

const CALLOUT_STYLES: Record<
  CalloutType,
  { icon: LucideIcon; box: string; iconColor: string }
> = {
  note: {
    icon: Lightbulb,
    box: "border-violet-500/30 bg-violet-500/10",
    iconColor: "text-violet-400",
  },
  info: {
    icon: Info,
    box: "border-sky-500/30 bg-sky-500/10",
    iconColor: "text-sky-400",
  },
  warning: {
    icon: AlertTriangle,
    box: "border-amber-500/30 bg-amber-500/10",
    iconColor: "text-amber-400",
  },
  error: {
    icon: XCircle,
    box: "border-red-500/30 bg-red-500/10",
    iconColor: "text-red-400",
  },
  passed: {
    icon: CheckCircle2,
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

function citationIndexFromChildren(children?: React.ReactNode): number | null {
  const text =
    typeof children === "string"
      ? children
      : Array.isArray(children) && children.length === 1 && typeof children[0] === "string"
        ? children[0]
        : null
  if (text === null) return null
  const index = Number.parseInt(text.trim(), 10)
  return /^\d{1,2}$/.test(text.trim()) && index >= 1 && index <= 99 ? index : null
}

function parseSuggestions(code: string): string[] | null {
  try {
    const parsed = JSON.parse(code)
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
      ? parsed.slice(0, 4)
      : null
  } catch {
    return null
  }
}

function SuggestionChips({
  suggestions,
  onSuggestionClick,
}: {
  suggestions: string[]
  onSuggestionClick: (text: string) => void
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Suggested follow-ups">
      {suggestions.map((text, index) => (
        <button
          key={`${index}-${text}`}
          type="button"
          onClick={() => onSuggestionClick(text)}
          title="Add to message box"
          className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-foreground/90 shadow-xs transition-colors hover:border-primary/40 hover:bg-accent"
        >
          <CornerDownRight className="size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-accent-text" />
          <span className="truncate">{text}</span>
        </button>
      ))}
    </div>
  )
}

export default function CalloutBox({
  type,
  children,
  sources,
  onSuggestionClick,
}: {
  type: CalloutType
  children: string
  sources?: Source[]
  onSuggestionClick?: (text: string) => void
}) {
  const style = CALLOUT_STYLES[type]
  const Icon = style.icon
  return (
    <div className={cn("my-3 flex items-start gap-2.5 rounded-xl border px-4 py-3", style.box)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", style.iconColor)} />
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <div className="min-w-0 flex-1 text-sm text-foreground/90">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
            rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
            components={{
              // Match the main renderer: numbered source links remain citation
              // chips and ordinary links open in a new tab.
              a: ({ href, children: linkChildren }) => (
                citationIndexFromChildren(linkChildren) !== null && href && /^https?:\/\//i.test(href) ? (
                  <CitationChip href={href} index={citationIndexFromChildren(linkChildren)!} sources={sources} />
                ) : (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-text underline decoration-primary/30 underline-offset-2 transition-colors hover:decoration-primary/70"
                  >
                    {linkChildren}
                  </a>
                )
              ),
              code: ({ className, children: codeChildren }) => {
                const text = String(codeChildren ?? "").replace(/^`+/, "").replace(/`+$/, "")
                if (className === "language-suggestions" && onSuggestionClick) {
                  const suggestions = parseSuggestions(text)
                  if (suggestions) return <SuggestionChips suggestions={suggestions} onSuggestionClick={onSuggestionClick} />
                }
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
                  <code className="rounded-[0.375em] border border-border/60 bg-card px-[0.45em] py-[0.15em] text-[0.9em] font-mono font-normal text-foreground/90">
                    {text}
                  </code>
                )
              },
              // Tighten paragraph spacing so multi-line bodies don't balloon
              p: ({ children: pChildren }) => (
                <p className="my-1 first:mt-0 last:mb-0">{pChildren}</p>
              ),
              // react-markdown wraps fenced blocks in <pre>. The code renderer
              // above supplies its own block wrapper, so unwrapping prevents
              // invalid nested <pre> elements and keeps suggestion chips live.
              pre: ({ children: preChildren }) => <>{preChildren}</>,
            }}
          >
            {children}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  )
}
