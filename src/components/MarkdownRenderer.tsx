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

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { ArrowUpDown, Check, ChevronDown, ChevronUp, Copy, CornerDownRight, PanelRightOpen, Quote, Search, X } from "lucide-react"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { parseChartSpec } from "@/lib/chartSpec"
import { parseDiffSpec } from "@/lib/diffSpec"
import { parseStepsSpec } from "@/lib/stepsSpec"
import { parseSourceCardSpec } from "@/lib/sourceCardSpec"
import QuoteCard, { parseQuoteSpec } from "./QuoteCard"
import DiffViewer from "./DiffViewer"
import StepsTimeline from "./StepsTimeline"
import SourceCardFence from "./SourceCardFence"
import FileTree from "./FileTree"
import CitationChip from "./CitationChip"
import MapEmbed from "./MapEmbed"
import { parseMapSpec } from "@/lib/mapSpec"
import type { Source } from "@/lib/sources"
import { parseCalloutType } from "@/lib/callout"

const MermaidRenderer = lazy(() => import("./MermaidRenderer"))
const ChartWidget = lazy(() => import("./ChartWidget"))
const SyntaxHighlighter = lazy(() => import("./SyntaxHighlightedCode"))
const CalloutBox = lazy(() => import("./CalloutBox"))
const ArtifactRenderer = lazy(() => import("./ArtifactRenderer"))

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
/** Tables: collapse to this many rows when longer, with a show-all toggle (mirrors code blocks). */
const PREVIEW_ROWS = 8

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
          <Suspense fallback={<pre className="m-0 overflow-x-auto p-4 text-sm">{displayCode}</pre>}>
            <SyntaxHighlighter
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
          </Suspense>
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
      className="rounded-[0.375em] border border-border/60 bg-card px-[0.45em] py-[0.15em] text-[0.9em] font-mono font-normal text-foreground/90"
    >
      {cleaned}
    </code>
  )
}

// ---------------------------------------------------------------------------
// Interactive table — sortable columns, live row filtering with match
// highlighting, sticky header on long tables, and copy-as-markdown.
// ---------------------------------------------------------------------------

/** Recursively extract the plain text of a React node (used for sorting/filtering). */
function nodeToText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(nodeToText).join("")
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode }
    return nodeToText(props.children)
  }
  return ""
}

interface ParsedTable {
  headers: React.ReactNode[]
  /** Per-column alignment from the markdown (GFM `:--:` etc.), if any. */
  headerAligns: (string | undefined)[]
  rows: React.ReactNode[][]
}

/**
 * Walk the react-markdown table element tree (table > thead > tr > th and
 * table > tbody > tr > td) and flatten it into header + row cell arrays,
 * preserving the original React nodes so rich content (links, inline code,
 * bold) survives sorting and filtering.
 */
function parseTableChildren(children?: React.ReactNode): ParsedTable {
  const headers: React.ReactNode[] = []
  const headerAligns: (string | undefined)[] = []
  const rows: React.ReactNode[][] = []

  const isTag = (node: React.ReactNode, tag: string): node is React.ReactElement =>
    React.isValidElement(node) && (node.type as string | undefined) === tag

  const collectCells = (row: React.ReactElement) => {
    const cells: React.ReactNode[] = []
    const aligns: (string | undefined)[] = []
    React.Children.forEach(row.props.children, (cell) => {
      if (!React.isValidElement(cell)) return
      const tag = cell.type as string | undefined
      if (tag !== "th" && tag !== "td") return
      const props = cell.props as {
        align?: string
        style?: { textAlign?: string }
        children?: React.ReactNode
      }
      aligns.push(props.align ?? props.style?.textAlign ?? undefined)
      cells.push(props.children ?? "")
    })
    return { cells, aligns }
  }

  React.Children.forEach(children, (section) => {
    if (!isTag(section, "thead") && !isTag(section, "tbody")) return
    const isHead = (section.type as string) === "thead"
    React.Children.forEach(section.props.children, (row) => {
      if (!isTag(row, "tr")) return
      const { cells, aligns } = collectCells(row)
      if (isHead && headers.length === 0) {
        headers.push(...cells)
        headerAligns.push(...aligns)
      } else {
        rows.push(cells)
      }
    })
  })

  return { headers, headerAligns, rows }
}

/**
 * Wrap substrings matching `q` (case-insensitive) in <mark>. Recurses into
 * element children so bold/links/code highlight too; skips elements that own
 * their HTML (katex) or use dangerouslySetInnerHTML.
 */
function highlightMatches(node: React.ReactNode, q: string): React.ReactNode {
  if (!q) return node
  if (typeof node === "string") {
    const needle = q.toLowerCase()
    const lower = node.toLowerCase()
    const parts: React.ReactNode[] = []
    let cursor = 0
    let idx = lower.indexOf(needle, cursor)
    let k = 0
    while (idx !== -1) {
      if (idx > cursor) parts.push(node.slice(cursor, idx))
      parts.push(
        <mark key={k++} className="rounded-[3px] bg-primary/25 px-0.5 text-inherit">
          {node.slice(idx, idx + needle.length)}
        </mark>,
      )
      cursor = idx + needle.length
      idx = lower.indexOf(needle, cursor)
    }
    if (cursor < node.length) parts.push(node.slice(cursor))
    return parts.length > 0 ? parts : node
  }
  if (Array.isArray(node)) {
    return node.map((child, i) => (
      <React.Fragment key={i}>{highlightMatches(child, q)}</React.Fragment>
    ))
  }
  if (React.isValidElement(node)) {
    const props = node.props as {
      className?: unknown
      dangerouslySetInnerHTML?: unknown
      children?: React.ReactNode
    }
    if (props.dangerouslySetInnerHTML) return node
    if (typeof props.className === "string" && /katex/i.test(props.className)) return node
    if (props.children == null) return node
    return React.cloneElement(node, { children: highlightMatches(props.children, q) })
  }
  return node
}

function Table({ children }: { children?: React.ReactNode }) {
  const { headers, headerAligns, rows } = useMemo(() => parseTableChildren(children), [children])
  const colCount = useMemo(
    () => Math.max(headers.length, ...rows.map((r) => r.length), 0),
    [headers, rows],
  )

  const [sortKey, setSortKey] = useState<number | null>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")
  const [query, setQuery] = useState("")
  const [filterOpen, setFilterOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [tableCollapsed, setTableCollapsed] = useState(true)

  // If the table's column structure changes (e.g. a new column streams in),
  // the old sort index / filter are meaningless — reset them.
  useEffect(() => {
    setSortKey(null)
    setSortDir("asc")
    setQuery("")
    setFilterOpen(false)
    setTableCollapsed(true)
  }, [colCount])

  /** Columns whose non-empty cells all look numeric (numbers, optional
   * currency prefix, optional % or signed value). */
  const numericCols = useMemo(() => {
    const clean = (t: string) =>
      t.replace(/,/g, "").replace(/^[£$€]/, "").replace(/%$/, "").trim()
    const isNumericText = (t: string) => {
      const cleaned = clean(t)
      return cleaned !== "" && /^[+-]?\d+(\.\d+)?$/.test(cleaned)
    }
    return Array.from({ length: colCount }, (_, c) => {
      const texts = rows
        .map((r) => nodeToText(r[c] ?? "").trim())
        .filter((t) => t !== "")
      if (texts.length < 2) return false
      return texts.every(isNumericText)
    })
  }, [rows, colCount])

  const numericValue = (t: string): number => {
    const cleaned = t.replace(/,/g, "").replace(/^[£$€]/, "").replace(/%$/, "").trim()
    const n = parseFloat(cleaned)
    return isNaN(n) ? 0 : n
  }

  const sortedRows = useMemo(() => {
    if (sortKey == null) return rows
    const numeric = numericCols[sortKey] ?? false
    const dir = sortDir === "asc" ? 1 : -1
    return [...rows].sort((a, b) => {
      const ta = nodeToText(a[sortKey] ?? "").trim()
      const tb = nodeToText(b[sortKey] ?? "").trim()
      if (numeric) {
        return (numericValue(ta) - numericValue(tb)) * dir
      }
      return ta.localeCompare(tb, undefined, { numeric: true, sensitivity: "base" }) * dir
    })
  }, [rows, sortKey, sortDir, numericCols])

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sortedRows
    return sortedRows.filter((row) =>
      row.some((cell) => nodeToText(cell ?? "").toLowerCase().includes(q)),
    )
  }, [sortedRows, query])

  /** Big tables collapse to a preview like code blocks — the toggle shows all rows. */
  const isLongTable = visibleRows.length > PREVIEW_ROWS
  const displayRows = isLongTable && tableCollapsed
    ? visibleRows.slice(0, PREVIEW_ROWS)
    : visibleRows

  const handleSortClick = (c: number) => {
    if (sortKey === c) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setSortKey(c)
      setSortDir(numericCols[c] ? "desc" : "asc")
    }
  }

  const handleCopy = useCallback(() => {
    if (headers.length === 0) return
    const lines: string[] = []
    lines.push("| " + headers.map(nodeToText).join(" | ") + " |")
    lines.push("|" + headers.map(() => " --- ").join("|") + "|")
    visibleRows.forEach((row) => {
      const cells = Array.from({ length: headers.length }, (_, c) =>
        nodeToText(row[c] ?? "").replace(/\|/g, "\\|"),
      )
      lines.push("| " + cells.join(" | ") + " |")
    })
    navigator.clipboard
      .writeText(lines.join("\n"))
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {
        // Clipboard unavailable
      })
  }, [headers, visibleRows])

  /** Body cell alignment: explicit markdown alignment wins, else right-align numeric columns. */
  const cellAlign = (c: number): React.CSSProperties | undefined => {
    const explicit = headerAligns[c]
    if (explicit) return { textAlign: explicit as React.CSSProperties["textAlign"] }
    if (numericCols[c]) return { textAlign: "right" }
    return undefined
  }

  /** Header button justification: match the column's data alignment so the
   * label sits over the edge it describes (right for numeric/right-aligned,
   * centre for GFM-centred columns). */
  const headerJustify = (c: number): string => {
    if (headerAligns[c] === "center") return "justify-center"
    if (headerAligns[c] === "right" || numericCols[c]) return "justify-end"
    return "justify-start"
  }

  return (
    <div className="my-4 not-prose">
      {/* Bare table in the text flow — no card box. Prose's 2em table margins
          were the historical "gap inside the box"; not-prose neutralises them
          and my-4 matches the surrounding paragraph spacing. */}
      <div className="overflow-x-auto">
        <table
          className="w-full border-separate border-spacing-0 text-sm"
          role="table"
        >
          <thead>
                <tr>
                  {headers.map((cell, c) => (
                    <th
                      key={c}
                      className={cn(
                        "group whitespace-nowrap border-b-2 border-border/60 bg-muted/20 p-0",
                        c > 0 && "border-l border-border/20",
                      )}
                    >
                      <div className="flex items-center">
                        <button
                          onClick={() => handleSortClick(c)}
                          title={
                            sortKey === c
                              ? `Sorted ${sortDir === "asc" ? "ascending" : "descending"} — click to reverse`
                              : `Sort by ${nodeToText(cell)}`
                          }
                          className={cn(
                            "flex w-full min-w-0 items-center gap-1.5 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wider transition-colors hover:bg-muted/30",
                            headerJustify(c),
                            sortKey === c
                              ? "text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <span className="min-w-0 truncate">{cell}</span>
                          {sortKey === c ? (
                            sortDir === "asc" ? (
                              <ChevronUp className="h-3 w-3 shrink-0 text-accent-text" />
                            ) : (
                              <ChevronDown className="h-3 w-3 shrink-0 text-accent-text" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 shrink-0 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />
                          )}
                        </button>
                        {c === colCount - 1 && (
                          <>
                            <button
                              onClick={() => setFilterOpen((v) => !v)}
                              title={filterOpen || query !== "" ? "Hide filter" : "Filter rows"}
                              aria-label={filterOpen || query !== "" ? "Hide filter" : "Filter rows"}
                              className={cn(
                                "shrink-0 rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:bg-muted/30 hover:text-foreground",
                                (filterOpen || query !== "") && "text-accent-text hover:text-accent-text",
                              )}
                            >
                              <Search className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={handleCopy}
                              title="Copy table as markdown"
                              aria-label="Copy table as markdown"
                              className="shrink-0 rounded-md p-1.5 pr-2.5 text-muted-foreground/60 transition-colors hover:bg-muted/30 hover:text-foreground"
                            >
                              {copied ? (
                                <Check className="h-3.5 w-3.5 text-green-500" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(filterOpen || query !== "") && (
                  <tr className="bg-muted/20">
                    <td colSpan={Math.max(headers.length, 1)} className="border-b border-border/60 px-2 py-1.5">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground/60" />
                        <input
                          autoFocus
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Filter rows…"
                          aria-label="Filter table rows"
                          className="w-full rounded-md border border-border/50 bg-background/80 py-1 pl-7 pr-6 text-xs text-foreground outline-none transition-colors placeholder:text-subtle focus:border-primary/50"
                        />
                        {query !== "" && (
                          <button
                            onClick={() => setQuery("")}
                            title="Clear filter"
                            aria-label="Clear filter"
                            className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(headers.length, 1)}
                      className="px-4 py-8 text-center text-xs text-muted-foreground/60"
                    >
                      {rows.length === 0 ? "Empty table" : `No rows match “${query.trim()}”`}
                    </td>
                  </tr>
                ) : (
                  displayRows.map((row, r) => (
                    <tr
                      key={r}
                      className="transition-colors hover:bg-muted/25"
                    >
                      {Array.from({ length: colCount }, (_, c) => (
                        <td
                          key={c}
                          className={cn(
                            "border-b border-border/60 px-4 py-2.5 align-top text-sm leading-relaxed text-foreground/90",
                            c > 0 && "border-l border-border/20",
                            r === displayRows.length - 1 && "border-b-0",
                            numericCols[c] && "text-right tabular-nums",
                          )}
                          style={cellAlign(c)}
                        >
                          {highlightMatches(row[c] ?? "", query)}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
          </table>
        </div>
        {/* Expand/collapse toggle for long tables (mirrors code blocks) */}
        {isLongTable && (
          <div className="flex justify-center pt-1">
            <button
              onClick={() => setTableCollapsed((v) => !v)}
              className="flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/30 hover:text-foreground"
            >
              {tableCollapsed ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Show all {visibleRows.length} rows</span>
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Show less</span>
                </>
              )}
            </button>
          </div>
        )}
    </div>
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
      className="text-accent-text underline decoration-primary/30 underline-offset-2 transition-colors hover:decoration-primary/70"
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
        className="mt-1 h-4 w-4 rounded border-border bg-muted text-accent-text"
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
          <CornerDownRight className="size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-accent-text" />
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
  callout: "callout",
  tree: "tree",
  diff: "diff",
  steps: "steps",
  timeline: "timeline",
  "source-card": "source card",
  citation: "source card",
  artifact: "artifact",
  "artifact-react": "artifact",
  "artifact-html": "artifact",
  "quote-email": "quote",
  "quote-whatsapp": "quote",
  "quote-file": "quote",
  map: "map",
}

// Placeholder heights per fence label (roughly the final element's height,
// so the streamed message doesn't jump when the fence completes).
const PLACEHOLDER_HEIGHTS: Record<string, string> = {
  suggestions: "h-10",
  callout: "h-12",
  artifact: "h-24",
  quote: "h-24",
  map: "h-[360px]",
  diff: "h-24",
  steps: "h-36",
  timeline: "h-36",
  "source card": "h-28",
}

function splitStreamingTail(content: string): {
  main: string
  tail: string | null
  tailCode: string
  tailLanguage: string
  tailTitle?: string
} {
  // Walk the lines tracking fence state. A fence is open when we've seen an
  // opener (```lang) without a matching closer (```).
  let fenceOpen = false
  let fenceLang = ""
  let fenceTitle = ""
  let tailStart = -1
  const lines = content.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed.startsWith("```")) {
      if (!fenceOpen) {
        fenceOpen = true
        const info = trimmed.slice(3).trim()
        const firstSpace = info.search(/\s/)
        const rawLanguage = firstSpace >= 0 ? info.slice(0, firstSpace) : info
        fenceLang = rawLanguage.toLowerCase().replace(/[:;]+$/, "")
        fenceTitle = info.slice(rawLanguage.length).replace(/^[:;\s]+/, "").trim()
        tailStart = i
      } else if (trimmed === "```" || trimmed.startsWith("``` ") || trimmed.replace(/`/g, "") === "") {
        fenceOpen = false
        tailStart = -1
      }
    }
  }
  if (!fenceOpen || tailStart === -1) {
    return { main: content, tail: null, tailCode: "", tailLanguage: "" }
  }
  const label = STREAMING_FENCE_LABELS[fenceLang]
  if (!label) return { main: content, tail: null, tailCode: "", tailLanguage: "" }
  return {
    main: lines.slice(0, tailStart).join("\n"),
    tail: label,
    tailCode: lines.slice(tailStart + 1).join("\n"),
    tailLanguage: fenceLang,
    tailTitle: fenceTitle || undefined,
  }
}

function StreamingFencePlaceholder({
  label,
  showLabel = true,
}: {
  label: string
  showLabel?: boolean
}) {
  const height = PLACEHOLDER_HEIGHTS[label] ?? "h-[160px]"
  const verb = label === "artifact" ? "Writing" : "Rendering"
  return (
    <div
      className={`my-3 flex ${height} items-center justify-center rounded-xl border border-border/70 bg-card shadow-sm`}
      aria-label={`${verb} ${label}`}
      aria-live="polite"
    >
      <div className="flex items-center gap-2 text-xs text-subtle">
        <span className="size-2 animate-pulse rounded-full bg-primary/70" />
        {showLabel && <span>{verb} {label}…</span>}
      </div>
    </div>
  )
}

function hasBalancedJavaScript(source: string): boolean {
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" }
  const stack: string[] = []
  let quote: "'" | '"' | "`" | null = null
  let escaped = false
  let lineComment = false
  let blockComment = false

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    const next = source[index + 1]

    if (lineComment) {
      if (char === String.fromCharCode(10)) lineComment = false
      continue
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false
        index += 1
      }
      continue
    }
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (char === String.fromCharCode(92)) {
        escaped = true
      } else if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === "/" && next === "/") {
      lineComment = true
      index += 1
      continue
    }
    if (char === "/" && next === "*") {
      blockComment = true
      index += 1
      continue
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char
      continue
    }
    if (char === "(" || char === "[" || char === "{") {
      stack.push(char)
    } else if (char === ")" || char === "]" || char === "}") {
      if (stack.pop() !== pairs[char]) return false
    }
  }

  return !quote && !lineComment && !blockComment && stack.length === 0
}

/**
 * Conservative gate for previews of an open streaming fence. It is deliberately
 * not a JavaScript parser: it only refuses to execute source that visibly ends
 * inside a string, delimiter or JSX element. A complete fence is still allowed
 * to report a normal Babel/runtime error in the iframe.
 */
function looksLikeCompleteArtifactSource(source: string, kind: "react" | "html"): boolean {
  const trimmed = source.trim()
  if (!trimmed || !hasBalancedJavaScript(trimmed)) return false
  if (kind === "react" && !trimmed.includes("export default")) return false
  if (/<[A-Za-z][^<>]*$/.test(trimmed)) return false

  const tags: string[] = []
  const tagPattern = /<>|<\/\s*>|<\/?([A-Za-z][A-Za-z0-9_.:-]*)(?:\s[^<>]*?)?\/?\/>/g
  let match: RegExpExecArray | null
  while ((match = tagPattern.exec(trimmed)) !== null) {
    const token = match[0]
    if (token === "<>") {
      tags.push("")
    } else if (token.startsWith("</")) {
      if (tags.pop() !== (match[1] || "")) return false
    } else if (!token.endsWith("/>") && match[1]) {
      tags.push(match[1])
    }
  }
  return tags.length === 0
}

function InlineArtifactPreview({
  code,
  language,
  title,
  streaming,
  onOpen,
}: {
  code: string
  language: "artifact-react" | "artifact-html"
  title?: string
  streaming: boolean
  onOpen?: (code: string, language: string, title?: string) => void
}) {
  const kind = language === "artifact-html" ? "html" : "react"
  const [stableCode, setStableCode] = useState<string | null>(null)
  const [writing, setWriting] = useState(true)
  const latestCode = useRef(code)

  useEffect(() => {
    latestCode.current = code
    setWriting(true)
    if (!looksLikeCompleteArtifactSource(code, kind)) return

    const timer = window.setTimeout(() => {
      if (latestCode.current === code) {
        setStableCode(code)
        setWriting(false)
      }
    }, streaming ? 280 : 120)
    return () => window.clearTimeout(timer)
  }, [code, kind, streaming])

  const status = writing
    ? streaming ? "Writing artifact…" : "Preparing preview…"
    : "Live preview"

  return (
    <div
      className="my-3 not-prose"
      role="region"
      aria-label={title || "Artifact preview"}
      aria-busy={writing}
      data-artifact-state={writing ? "writing" : "ready"}
    >
      <div className="mb-1 flex min-h-7 items-center justify-between gap-3 px-1 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground">{title || "Artifact"}</span>
          <span className={writing ? "text-accent-text" : "text-subtle"}>{status}</span>
        </div>
        {onOpen && stableCode && (
          <button
            type="button"
            className="shrink-0 rounded-md px-2 py-1 text-subtle transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => onOpen(stableCode, language, title)}
          >
            Open full view
          </button>
        )}
      </div>

      {stableCode ? (
        <Suspense fallback={<StreamingFencePlaceholder label="artifact" showLabel={false} />}>
          <ArtifactRenderer code={stableCode} language={language} view="preview" />
        </Suspense>
      ) : (
        <StreamingFencePlaceholder label="artifact" showLabel={false} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Standard Markdown blockquotes
function BlockquotePanel({ children }: { children?: React.ReactNode }) {
  return (
    <blockquote className="not-prose my-3 flex items-start gap-3 rounded-xl border border-input bg-muted px-4 py-3 shadow-sm">
      <Quote className="mt-0.5 size-4 shrink-0 text-accent-text/75" aria-hidden="true" />
      <div
        className={cn(
          "min-w-0 flex-1 text-sm leading-relaxed text-foreground/90",
          "[&>p]:my-1 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0",
          "[&>ul]:my-2 [&>ul]:list-disc [&>ul]:pl-5 [&>ol]:my-2 [&>ol]:list-decimal [&>ol]:pl-5",
          "[&>li]:my-0",
        )}
      >
        {children}
      </div>
    </blockquote>
  )
}

// ---------------------------------------------------------------------------
// Main renderer
/**
 * MarkdownRenderer is the core rendering component.
 *
 * It takes markdown text and renders it using react-markdown with custom
 * components for code blocks, tables, links, and more.
 * Standard `>` blockquotes are rendered as compact quote panels.
 *
 * Fenced blocks it understands:
 *   ```chart         → Recharts bar/line/area/donut widget
 *   ```mermaid       → Mermaid diagram (also flowchart / diagram)
 *   ```suggestions   → tappable follow-up chips
 *   ```diff          → unified diff viewer
 *   ```steps         → ordered status timeline
 *   ```timeline      → chronological event timeline
 *   ```source-card   → rich evidence/source card
 *   ```callout: TYPE → Jira-style info panel (note/info/warning/error/passed)
 *   ```tree           → file tree
 *   ```artifact-*    → sandboxed artifact launcher card
 *   ```map           → Google Maps place, multi-place, directions, or view card
 *   ```quote-email   → live email quote card (fetches full email, highlights snippet)
 *   ```quote-whatsapp → embedded WhatsApp message card
 *   ```quote-file    → file card with download/preview via /api/media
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
  const { main, tail, tailCode, tailLanguage, tailTitle } = splitStreamingTail(streaming ? content : "")
  const renderContent = streaming ? main : content
  const streamingArtifactLanguage = tail === "artifact"
    ? tailLanguage === "artifact-html" ? "artifact-html" : "artifact-react"
    : null
  const containsMath = /(^|[^\\])\$\$|\\(?:\(|\[|begin\{)/.test(renderContent)
  const [mathPlugins, setMathPlugins] = useState<typeof import("../lib/markdownMath") | null>(null)

  // Keep remark-math, rehype-katex and the KaTeX stylesheet out of the initial
  // bundle. A plain Markdown response never needs them; import them once when
  // the content actually contains block or escaped math syntax.
  useEffect(() => {
    if (!containsMath || mathPlugins) return
    let cancelled = false
    void import("../lib/markdownMath").then((module) => {
      if (!cancelled) setMathPlugins(module)
    })
    return () => {
      cancelled = true
    }
  }, [containsMath, mathPlugins])

  // Plugin lists are static — memoize them so the components map below keeps
  // a stable identity across streaming deltas (see note there).
  const remarkPlugins: import("unified").PluggableList = useMemo(
    () => mathPlugins
      ? [remarkGfm, mathPlugins.getRemarkMathPlugin()]
      : [remarkGfm],
    [mathPlugins],
  )
  const rehypePlugins: import("unified").PluggableList = useMemo(
    () => mathPlugins
      ? [mathPlugins.getRehypeKatexPlugin()]
      : [],
    [mathPlugins],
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

  // Shared components map used by the main ReactMarkdown instance. Every
  // custom fence has a readable plain-code fallback when its spec is invalid.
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
      // ```diff → standard unified diff rendered as a file-aware card.
      if (language === "diff") {
        const diffFiles = parseDiffSpec(code)
        if (diffFiles) return <DiffViewer files={diffFiles} raw={code} />
      }
      // ```steps / ```timeline → structured work or event timeline.
      if (language === "steps" || language === "timeline") {
        const stepsSpec = parseStepsSpec(code)
        if (stepsSpec) {
          return <StepsTimeline spec={stepsSpec} mode={language} />
        }
      }
      // ```source-card → non-fetching rich source/evidence card.
      if (language === "source-card" || language === "citation") {
        const sourceSpec = parseSourceCardSpec(code)
        if (sourceSpec) return <SourceCardFence spec={sourceSpec} sources={sources} />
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
        return (
          <Suspense fallback={<StreamingFencePlaceholder label="callout" />}>
            <CalloutBox
              type={calloutType}
              sources={sources}
              onSuggestionClick={onSuggestionClick}
            >
              {code}
            </CalloutBox>
          </Suspense>
        )
      }
      // ```tree → file tree
      if (language === "tree") {
        return <FileTree code={code} />
      }
      // ```map → Google Maps place, multi-place, directions, or view card.
      // Invalid JSON falls back to a normal code block, and a missing Embed
      // key leaves a safe deep link or the self-contained multi-place map.
      if (language === "map") {
        const mapSpec = parseMapSpec(code)
        if (mapSpec) return <MapEmbed spec={mapSpec} />
      }
      const artifactInfo = parseArtifactInfo(className, props.node?.data?.meta)
      if (artifactInfo) {
        if (streamingRef.current) {
          return (
            <InlineArtifactPreview
              code={code}
              language={artifactInfo.language}
              title={artifactInfo.title}
              streaming
              onOpen={onArtifactSidebar}
            />
          )
        }
        return <ArtifactCard code={code} language={artifactInfo.language} title={artifactInfo.title} onOpen={onArtifactSidebar} />
      }
      // ```quote-email / ```quote-whatsapp / ```quote-file → live quote card
      if (language === "quote-email" || language === "quote-whatsapp" || language === "quote-file") {
        const quoteSpec = parseQuoteSpec(code)
        if (quoteSpec) {
          return <QuoteCard kind={language.replace("quote-", "") as "email" | "whatsapp" | "file"} spec={quoteSpec} />
        }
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
    // renderers (chart, diff, steps, timeline, source card, mermaid, callout,
    // tree, artifact)
    // and CodeBlock each draw their own card, so the outer <pre> only
    // imposed its monospace font on their contents — including SVG text
    // inside charts. Unwrap it; the inner components handle their own
    // styling.
    pre({ children }) {
      return <>{children}</>
    },

    // Standard Markdown blockquotes become compact quote panels. This keeps
    // ordinary `>` quotes readable without requiring a custom fence.
    blockquote: BlockquotePanel,

    // Interactive tables (sortable columns + row filtering)
    table: Table,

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
    <div className="prose prose-sm max-w-none dark:prose-invert prose-pre:m-0 prose-pre:bg-transparent prose-pre:p-0 prose-code:before:content-none prose-code:after:content-none">
      {renderMarkdown(renderContent)}
      {streamingArtifactLanguage ? (
        <InlineArtifactPreview
          code={tailCode}
          language={streamingArtifactLanguage}
          title={tailTitle}
          streaming
          onOpen={onArtifactSidebar}
        />
      ) : tail ? (
        <StreamingFencePlaceholder label={tail} />
      ) : null}
    </div>
  )
}
