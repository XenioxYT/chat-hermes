/**
 * MarkdownRenderer
 *
 * A comprehensive markdown rendering component that handles:
 * - GitHub Flavored Markdown (tables, task lists, strikethrough, etc.)
 * - LaTeX math (block with $$...$$ only; single $ is literal to avoid price mangling)
 * - Syntax-highlighted code blocks with copy buttons
 * - Standard formatting (bold, italic, links, images)
 *
 * Built on react-markdown with extension plugins for GFM and math.
 * Code highlighting uses react-syntax-highlighter with a dark theme.
 *
 * To add new rendering capabilities (charts, interactive components, etc.),
 * create a new custom component and add it to the components map below.
 */

import React, { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter"
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism"
import { Copy, Check, ChevronDown, ChevronUp, PanelRightOpen, CornerDownRight } from "lucide-react"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { parseChartSpec } from "@/lib/chartSpec"
import CollapsibleSection from "./CollapsibleSection"
import CalloutBox, { parseCalloutType } from "./CalloutBox"
import ProgressBar, { parseProgressSpec } from "./ProgressBar"
import FileTree from "./FileTree"
import CitationChip from "./CitationChip"
import type { Source } from "@/lib/sources"

const MermaidRenderer = lazy(() => import("./MermaidRenderer"))
const ChartWidget = lazy(() => import("./ChartWidget"))

// Import KaTeX CSS for math rendering
import "katex/dist/katex.min.css"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MarkdownRendererProps {
  /** The markdown content to render */
  content: string
  /** True while this message is still streaming from the gateway. When set,
   * an unterminated ```chart / ```mermaid fence at the end of the content is
   * replaced with a placeholder instead of rendering the raw fence text —
   * otherwise the partial JSON flashes as a code block before the chart. */
  streaming?: boolean
  /** Called when an artifact sidebar button is clicked */
  onArtifactSidebar?: (code: string, language: string, title?: string) => void
  /** Optional rewriter for image srcs (e.g. resolving relative paths) */
  rewriteImageSrc?: (src: string) => string
  /** Called when a ```suggestions chip is clicked — fills the composer */
  onSuggestionClick?: (text: string) => void
  /** The message's source list — enables [n](url) citations to render as
   * favicon chips with hover previews. Absent → citations render as plain links. */
  sources?: Source[]
}

function normalizeFenceLanguage(className?: string): string {
  const match = /language-([^\s]+)/.exec(className || "")
  return match ? match[1].toLowerCase() : ""
}

interface ArtifactInfo {
  kind: "react" | "html"
  language: "artifact-react" | "artifact-html"
  title?: string
}

/**
 * Parse an artifact fence. react-markdown truncates the code element's
 * className to the first whitespace-delimited token (e.g. `language-artifact-react:`),
 * so the kind is read from that token (trailing colons stripped) and the title
 * from the hast node's `data.meta` — which holds the remainder of the fence
 * info string, e.g. ```artifact-react: Pricing Dashboard.
 */
function parseArtifactInfo(className?: string, meta?: unknown): ArtifactInfo | null {
  const token = String(className || "")
    .replace(/^language-/, "")
    .replace(/[:;\s]+$/, "")
    .trim()
    .toLowerCase()
  const isHtml = token === "artifact-html"
  const isArtifact =
    token === "artifact" ||
    token === "artifact-react" ||
    token === "artifact-tsx" ||
    token === "artifact-jsx" ||
    token === "artifact-shadcn" ||
    isHtml
  if (!isArtifact) return null
  const title = typeof meta === "string" ? meta.trim() || undefined : undefined
  return {
    kind: isHtml ? "html" : "react",
    language: isHtml ? "artifact-html" : "artifact-react",
    title,
  }
}

// ---------------------------------------------------------------------------
// Custom code block component with copy button
// ---------------------------------------------------------------------------

/**
 * CodeBlock renders a fenced code block with syntax highlighting and a
 * copy-to-clipboard button. Uses Prism.js via react-syntax-highlighter
 * with the One Dark theme for consistency with the dark UI.
 */
const LONG_CODE_THRESHOLD = 50
const PREVIEW_LINES = 15

function CodeBlock({
  className,
  children,
  ...props
}: {
  className?: string
  children?: React.ReactNode
}) {
  const [copied, setCopied] = useState(false)
  const [isCollapsed, setIsCollapsed] = useState(true)

  // Extract the language from the className (e.g., "language-python")
  const language = normalizeFenceLanguage(className)
  const code = String(children).replace(/\n$/, "")
  const lines = code.split("\n")
  const lineCount = lines.length
  const isLongCode = lineCount > LONG_CODE_THRESHOLD
  const displayCode = isLongCode && isCollapsed
    ? lines.slice(0, PREVIEW_LINES).join("\n")
    : code

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API not available
    }
  }

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => !prev)
  }, [])

  return (
    <div className="group relative my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      {/* Header bar showing language and copy button */}
      <div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
        <span>{language || "code"}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs opacity-0 transition-opacity hover:bg-muted/70 group-hover:opacity-100"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-green-500" />
              <span className="text-green-500">Copied!</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      {/* Syntax-highlighted code with collapse support */}
      <div className="overflow-x-auto relative">
        <motion.div
          layout
          transition={{ duration: 0.3, ease: "easeInOut" }}
        >
          <SyntaxHighlighter
            style={oneDark}
            language={language || "text"}
            PreTag="div"
            customStyle={{
              margin: 0,
              borderRadius: 0,
              padding: "1rem",
              fontSize: "0.875rem",
              lineHeight: "1.5",
            }}
            {...props}
          >
            {displayCode}
          </SyntaxHighlighter>
        </motion.div>

        {/* Gradient fade overlay when collapsed */}
        {isLongCode && isCollapsed && (
          <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-card via-card/80 to-transparent pointer-events-none" />
        )}
      </div>

      {/* Expand/collapse toggle for long code blocks */}
      {isLongCode && (
        <motion.div
          className="flex justify-center border-t border-border/50 bg-muted/20"
          layout
          transition={{ duration: 0.3, ease: "easeInOut" }}
        >
          <button
            onClick={toggleCollapse}
            className="flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:bg-muted/50"
          >
            {isCollapsed ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                <span>Show all {lineCount} lines</span>
              </>
            ) : (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                <span>Show less</span>
              </>
            )}
          </button>
        </motion.div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Inline code component
// ---------------------------------------------------------------------------

function InlineCode(props: { children?: React.ReactNode }) {
  const text = String(props.children ?? "")
  // Strip any number of leading/trailing backtick characters that may leak
  // from the markdown parser. react-markdown should already deliver clean
  // content, but some edge cases (nested backticks, escaped delimiters) can
  // pass backticks through.
  const cleaned = text.replace(/^`+/, "").replace(/`+$/, "")
  return (
    <code
      className="rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[0.9em] font-mono text-foreground/90"
    >
      {cleaned}
    </code>
  )
}

// ---------------------------------------------------------------------------
// Table components with copy-markdown button and improved readability
// ---------------------------------------------------------------------------

function Table({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  const tableRef = useRef<HTMLDivElement>(null)

  const handleCopyMarkdown = useCallback(() => {
    const el = tableRef.current?.querySelector("table")
    if (!el) return

    const rows = el.querySelectorAll("tr")
    if (rows.length === 0) return

    const lines: string[] = []
    let columnCount = 0

    rows.forEach((row, rowIdx) => {
      const cells = row.querySelectorAll("th, td")
      const cellTexts: string[] = []
      cells.forEach((cell) => {
        // Get text content, clean up whitespace
        const text = (cell.textContent || "")
          .replace(/\s+/g, " ")
          .trim()
        cellTexts.push(text)
      })
      columnCount = Math.max(columnCount, cellTexts.length)

      if (rowIdx === 0) {
        // Header row
        lines.push("| " + cellTexts.join(" | ") + " |")
        // Separator row
        lines.push(
          "|" +
            cellTexts
              .map(() => " --- ")
              .join("|") +
            "|",
        )
      } else {
        lines.push("| " + cellTexts.join(" | ") + " |")
      }
    })

    const markdown = lines.join("\n")
    navigator.clipboard.writeText(markdown).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {
      // Clipboard not available
    })
  }, [])

  return (
    <div className="group relative my-4">
      <div ref={tableRef} className="overflow-x-auto rounded-xl border border-border/70 bg-card shadow-sm">
        <table className="w-full border-collapse text-sm" role="table">
          {children}
        </table>
      </div>
      <button
        onClick={handleCopyMarkdown}
        className={cn(
          "absolute right-2 top-2 flex items-center gap-1 rounded-md px-2 py-1 text-xs",
          "opacity-0 transition-opacity group-hover:opacity-100",
          "border border-border/50 bg-background/50 backdrop-blur",
          "hover:bg-accent",
        )}
        title="Copy table as markdown"
      >
        {copied ? (
          <>
            <Check className="h-3 w-3 text-green-500" />
            <span className="text-green-500">Copied!</span>
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" />
            <span>Copy markdown</span>
          </>
        )}
      </button>
    </div>
  )
}

function TableHead(props: { children?: React.ReactNode }) {
  return (
    <thead className="bg-muted/40">{props.children}</thead>
  )
}

function TableRow(props: { children?: React.ReactNode }) {
  return (
    <tr className="border-b border-border/40 transition-colors hover:bg-muted/20" {...props} />
  )
}

function TableCell({
  isHeader,
  children,
  ...props
}: {
  isHeader?: boolean
  children?: React.ReactNode
}) {
  const Tag = isHeader ? "th" : "td"
  return (
    <Tag
      className={cn(
        "px-4 py-3 text-left",
        isHeader
          ? "text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          : "text-sm leading-relaxed text-foreground/90",
      )}
      {...props}
    >
      {children}
    </Tag>
  )
}

// ---------------------------------------------------------------------------
// Link component (opens in new tab)
// ---------------------------------------------------------------------------

/**
 * Detect a citation-style link: visible text is a bare 1–2 digit number,
 * e.g. `[1](https://example.com)`. These render as favicon chips instead of
 * plain links. Anything else (real labels, headings, anchors) renders normally.
 */
function citationIndexFromChildren(children?: React.ReactNode): number | null {
  const text =
    typeof children === "string"
      ? children
      : Array.isArray(children) && children.length === 1 && typeof children[0] === "string"
        ? children[0]
        : null
  if (text === null) return null
  const trimmed = text.trim()
  if (!/^\d{1,2}$/.test(trimmed)) return null
  const n = parseInt(trimmed, 10)
  return n >= 1 && n <= 99 ? n : null
}

function Link({
  href,
  children,
  sources,
  ...props
}: {
  href?: string
  children?: React.ReactNode
  sources?: Source[]
}) {
  const citationIndex = citationIndexFromChildren(children)
  if (citationIndex !== null && href && /^https?:\/\//i.test(href)) {
    return <CitationChip href={href} index={citationIndex} sources={sources} />
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline decoration-primary/30 underline-offset-2 transition-colors hover:decoration-primary/70"
      {...props}
    >
      {children}
    </a>
  )
}

// ---------------------------------------------------------------------------
// Task list item (checkbox)
// ---------------------------------------------------------------------------

function TaskListItem({
  checked,
  children,
  ...props
}: {
  checked?: boolean
  children?: React.ReactNode
}) {
  return (
    <li className="flex items-start gap-2" {...props}>
      <input
        type="checkbox"
        checked={checked}
        readOnly
        className="mt-1 h-4 w-4 rounded border-border bg-muted text-primary"
      />
      <span>{children}</span>
    </li>
  )
}

// ---------------------------------------------------------------------------
// Explicit artifact launcher
// ---------------------------------------------------------------------------

function ArtifactCard({
  code,
  language,
  title,
  onOpen,
}: {
  code: string
  language: string
  title?: string
  onOpen?: (code: string, language: string, title?: string) => void
}) {
  const open = () => onOpen?.(code, language, title)
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          open()
        }
      }}
      className="group my-3 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-4 py-3 shadow-sm transition-colors hover:border-border hover:bg-accent/50"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{title ?? "Untitled artifact"}</p>
        <p className="truncate text-xs text-muted-foreground">Open in the artifact sidebar</p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors group-hover:border-border/60 group-hover:bg-accent">
        <PanelRightOpen className="size-4" />
        Open
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Suggestion chips — ```suggestions fenced block → tappable follow-up chips
// ---------------------------------------------------------------------------
// The agent ends a message with a fenced block:
//
//   ```suggestions
//   ["Show me the diff", "Turn this into a cron job"]
//   ```
//
// The renderer intercepts it (instead of drawing a code block), parses the
// JSON array of strings, and renders a chip row. Clicking a chip calls
// onSuggestionClick(text) — the composer fills with the text so the user can
// edit before sending. Invalid JSON or a missing handler degrades to the
// normal code block.

function parseSuggestions(code: string): string[] | null {
  try {
    const parsed = JSON.parse(code)
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
      // Cap at 4 chips — enough to be useful, not enough to become a wall
      return parsed.slice(0, 4)
    }
    return null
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
      {suggestions.map((text, i) => (
        <button
          key={`${i}-${text}`}
          type="button"
          onClick={() => onSuggestionClick(text)}
          title="Add to message box"
          className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-foreground/90 shadow-xs transition-colors hover:border-primary/40 hover:bg-accent"
        >
          <CornerDownRight className="size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
          <span className="truncate">{text}</span>
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Streaming tail handling — prevents raw fence text flashing while streaming
// ---------------------------------------------------------------------------
// While a message is streaming, an unclosed ```chart / ```mermaid fence at
// the end of the content would be parsed by react-markdown as an ordinary
// code block (the closing ``` hasn't arrived yet), so the user sees the raw
// JSON/DSL text flash, then the chart pops in when the fence completes.
// splitStreamingTail detects the unterminated fence and returns the content
// up to it, plus a label for the placeholder that stands in until it closes.

const STREAMING_FENCE_LABELS: Record<string, string> = {
  chart: "chart",
  mermaid: "diagram",
  flowchart: "diagram",
  diagram: "diagram",
  suggestions: "suggestions",
  section: "section",
  callout: "callout",
  progress: "progress",
  tree: "tree",
  artifact: "artifact",
  "artifact-react": "artifact",
  "artifact-html": "artifact",
}

// Placeholder heights per fence label (roughly the final element's height,
// so the streamed message doesn't jump when the fence completes).
const PLACEHOLDER_HEIGHTS: Record<string, string> = {
  suggestions: "h-10",
  section: "h-12",
  callout: "h-12",
  progress: "h-16",
  artifact: "h-24",
}

function splitStreamingTail(content: string): { main: string; tail: string | null } {
  // Walk the lines tracking fence state. A fence is open when we've seen an
  // opener (```lang) without a matching closer (```).
  let fenceOpen = false
  let fenceLang = ""
  let tailStart = -1
  const lines = content.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed.startsWith("```")) {
      if (!fenceOpen) {
        fenceOpen = true
        // Strip trailing colons so "callout:" / "artifact-react:" fences
        // resolve to their label keys.
        fenceLang = trimmed.replace(/^```/, "").trim().split(/\s+/)[0]?.toLowerCase().replace(/[:;]+$/, "") || ""
        tailStart = i
      } else if (trimmed === "```" || trimmed.startsWith("``` ") || trimmed.replace(/`/g, "") === "") {
        fenceOpen = false
        tailStart = -1
      }
    }
  }
  if (!fenceOpen || tailStart === -1) return { main: content, tail: null }
  const label = STREAMING_FENCE_LABELS[fenceLang]
  if (!label) return { main: content, tail: null }
  return { main: lines.slice(0, tailStart).join("\n"), tail: label }
}

/** Skeleton that stands in for a streaming chart/diagram until the fence closes. */
function StreamingFencePlaceholder({ label }: { label: string }) {
  const height = PLACEHOLDER_HEIGHTS[label] ?? "h-[160px]"
  return (
    <div
      className={`my-3 flex ${height} items-center justify-center rounded-xl border border-border/70 bg-card shadow-sm`}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="size-2 animate-pulse rounded-full bg-primary/70" />
        <span>Rendering {label}…</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// ```section fence — agent-specified collapsible section
// ---------------------------------------------------------------------------
// First line is JSON with a required `title` and optional `description`;
// the rest of the fence body is markdown rendered inside the section.
// Collapsed by default. Invalid JSON degrades to a code block.
//
//   ```section
//   {"title": "Deployment summary", "description": "✅ Build passed · ✅ Deployed · ⚠️ 2 warnings"}
//
//   Full markdown body here...
//   ```

interface SectionSpec {
  title: string
  description?: string
  body: string
}

function parseSectionSpec(code: string): SectionSpec | null {
  const firstNewline = code.indexOf("\n")
  const firstLine = (firstNewline === -1 ? code : code.slice(0, firstNewline)).trim()
  try {
    const raw = JSON.parse(firstLine)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
    const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : null
    if (!title) return null
    const description =
      typeof raw.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : undefined
    const body = firstNewline === -1 ? "" : code.slice(firstNewline + 1).replace(/^\n+/, "").trimEnd()
    return { title, description, body }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Main renderer
// ---------------------------------------------------------------------------

/**
 * MarkdownRenderer is the core rendering component.
 *
 * It takes markdown text and renders it using react-markdown with custom
 * components for code blocks, tables, links, and more.
 *
 * Fenced blocks it understands:
 *   ```chart         → Recharts bar/line/area/donut widget
 *   ```mermaid       → Mermaid diagram (also flowchart / diagram)
 *   ```suggestions   → tappable follow-up chips
 *   ```section       → collapsible section (collapsed by default)
 *   ```callout: TYPE → Jira-style info panel (note/info/warning/error/passed)
 *   ```progress      → labelled progress bar
 *   ```tree          → file tree
 *   ```artifact-*    → sandboxed artifact launcher card
 */

export default function MarkdownRenderer({
  content,
  streaming,
  onArtifactSidebar,
  rewriteImageSrc,
  onSuggestionClick,
  sources,
}: MarkdownRendererProps) {
  // While streaming, cut any unterminated fence out of the markdown so the
  // raw JSON/DSL doesn't flash as a code block; render a placeholder instead.
  const { main, tail } = splitStreamingTail(streaming ? content : "")
  const renderContent = streaming ? main : content

  // Plugin lists are static — memoize them so the components map below keeps
  // a stable identity across streaming deltas (see note there).
  const remarkPlugins: import("unified").PluggableList = useMemo(
    () => [remarkGfm, [remarkMath, { singleDollarTextMath: false }]],
    [],
  )
  const rehypePlugins: import("unified").PluggableList = useMemo(
    () => [[rehypeKatex, { throwOnError: false, strict: false }]],
    [],
  )

  // Live streaming flag via ref: the components map is memoized below so that
  // every custom component function keeps a stable identity between streaming
  // deltas. If the map were recreated per render (new function identities),
  // ReactMarkdown would treat each custom block's component as a *different
  // element type* and unmount/remount its whole subtree on every delta — the
  // mermaid card then tore down and re-parsed ~40× per stream (the flash).
  // Mutating a ref keeps the fresh value readable inside the render without
  // making the memo depend on it (which would recreate the map — and remount
  // every block — at stream start/end).
  const streamingRef = useRef(streaming)
  streamingRef.current = streaming

  // Shared components map — used by the main ReactMarkdown AND nested
  // instances (```section fence bodies) so every fence works anywhere
  // markdown is rendered.
  const markdownComponents = useMemo(() => ({
    // Code blocks with syntax highlighting
    code({ className, children, ...props }) {
      const language = normalizeFenceLanguage(className)
      const code = String(children).replace(/\n$/, "")
      // ```suggestions fence → follow-up chip row (only when a click
      // handler is wired; invalid JSON degrades to a code block below)
      if (language === "suggestions" && onSuggestionClick) {
        const suggestions = parseSuggestions(code)
        if (suggestions) {
          return <SuggestionChips suggestions={suggestions} onSuggestionClick={onSuggestionClick} />
        }
      }
      // ```chart fence → display-only chart widget (bar/line/area/donut).
      // Invalid JSON or an unknown type degrades to a code block.
      if (language === "chart") {
        const chartSpec = parseChartSpec(code)
        if (chartSpec) {
          return (
            <Suspense
              fallback={
                <div className="my-3 h-[220px] animate-pulse rounded-xl border border-border/70 bg-muted/40" />
              }
            >
              <ChartWidget spec={chartSpec} />
            </Suspense>
          )
        }
      }
      if (["mermaid", "flowchart", "diagram"].includes(language)) {
        return (
          <Suspense fallback={<StreamingFencePlaceholder label="diagram" />}>
            <MermaidRenderer code={code} streaming={streamingRef.current} />
          </Suspense>
        )
      }
      // ```callout: note|info|warning|error|passed → Jira-style panel
      const calloutType = parseCalloutType(className, props.node?.data?.meta)
      if (calloutType) {
        return <CalloutBox type={calloutType}>{code}</CalloutBox>
      }
      // ```section → collapsible section, collapsed by default
      if (language === "section") {
        const sectionSpec = parseSectionSpec(code)
        if (sectionSpec) {
          return (
            <CollapsibleSection
              title={sectionSpec.title}
              description={sectionSpec.description}
              defaultOpen={false}
            >
              {sectionSpec.body.trim() ? (
                <ReactMarkdown
                  remarkPlugins={remarkPlugins}
                  rehypePlugins={rehypePlugins}
                  components={markdownComponents}
                >
                  {sectionSpec.body}
                </ReactMarkdown>
              ) : null}
            </CollapsibleSection>
          )
        }
      }
      // ```progress → labelled progress bar
      if (language === "progress") {
        const progressSpec = parseProgressSpec(code)
        if (progressSpec) return <ProgressBar spec={progressSpec} />
      }
      // ```tree → file tree
      if (language === "tree") {
        return <FileTree code={code} />
      }
      const artifactInfo = parseArtifactInfo(className, props.node?.data?.meta)
      if (artifactInfo) {
        return <ArtifactCard code={code} language={artifactInfo.language} title={artifactInfo.title} onOpen={onArtifactSidebar} />
      }
      // Fenced code blocks have a className; inline code doesn't
      return language ? (
        <CodeBlock className={className} {...props}>
          {children}
        </CodeBlock>
      ) : (
        <InlineCode {...props}>{children}</InlineCode>
      )
    },

    // react-markdown wraps every fenced block in <pre><code>. Our custom
    // renderers (chart, mermaid, callout, section, progress, tree, artifact)
    // and CodeBlock each draw their own card, so the outer <pre> only
    // imposed its monospace font on their contents — including SVG text
    // inside charts. Unwrap it; the inner components handle their own
    // styling.
    pre({ children }) {
      return <>{children}</>
    },

    // Tables with styled borders
    table: Table,
    thead: TableHead,
    tr: TableRow,
    th: (props) => <TableCell isHeader {...props} />,
    td: (props) => <TableCell {...props} />,

    // Links open in new tab; [n](url) citations render as favicon chips
    a: (props) => <Link {...props} sources={sources} />,

    // Images — optionally rewrite the src (e.g. resolving relative
    // paths against the previewed file's directory).
    img({ src, node, ...props }) {
      return <img src={rewriteImageSrc ? rewriteImageSrc(src || "") : src} {...props} />
    },

    // Task list items with native checkboxes
    input: (props) => {
      if (props?.type === "checkbox") {
        return (
          <TaskListItem checked={props.checked}>
            {/* Children rendered by the parent li */}
          </TaskListItem>
        )
      }
      return <input {...props} />
    },

    // Standard HTML elements with minimal styling overrides
    // All base styles come from Tailwind's prose plugin
  }), [
    onSuggestionClick,
    onArtifactSidebar,
    sources,
    rewriteImageSrc,
    remarkPlugins,
    rehypePlugins,
  ])

  const renderMarkdown = (text: string) => (
    <ReactMarkdown
      // Plugins: GFM adds tables, strikethrough, task lists, etc.
      // Math plugins add $...$ and $$...$$ LaTeX support
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={markdownComponents}
    >
      {text}
    </ReactMarkdown>
  )

  return (
    <div className="prose prose-sm max-w-none dark:prose-invert prose-pre:m-0 prose-pre:bg-transparent prose-pre:p-0">
      {renderMarkdown(renderContent)}
      {tail && <StreamingFencePlaceholder label={tail} />}
    </div>
  )
}
