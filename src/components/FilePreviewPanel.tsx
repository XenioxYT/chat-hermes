import { useEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { Download, FileText, Loader2, X } from "lucide-react"
import MarkdownRenderer from "./LazyMarkdownRenderer"
import { Button, buttonVariants } from "@/components/ui/button"
import { localMediaUrl, mediaFileUrl } from "../api/client"
import { cn } from "@/lib/utils"

// ---------------------------------------------------------------------------
// FilePreviewPanel — right-side preview panel for attached files
// ---------------------------------------------------------------------------
// Opens when the user clicks a file pill for a previewable file (markdown or
// plain text/code). Renders markdown through MarkdownRenderer (tables, code
// blocks, mermaid and LaTeX all work); other text files render as raw mono
// text. The header always offers an explicit Download link.
//
// The panel animates in/out as a drawer (width 0 → N), so the conversation
// reflows smoothly rather than jumping. It is draggable on its left edge to
// resize (320–760px, persisted in localStorage).
//
// SPA-only feature: the file content is fetched from the existing
// /api/media endpoint (JWT token in the query string), so no adapter change
// and no gateway restart are required.

export interface PreviewFile {
  path: string
  url: string
  filename: string
}

const MARKDOWN_RE = /\.(md|markdown|mdx)$/i
const TEXT_RE =
  /\.(txt|log|json|jsonl|yaml|yml|toml|csv|tsv|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|sh|bash|zsh|fish|sql|java|c|h|cpp|hpp|cc|go|rs|rb|php|swift|kt|lua|r|pl|dart|vue|svelte|diff|patch|ini|env|conf|cfg)$/i

/** Files that open the preview panel instead of downloading directly. */
export function isPreviewableFile(path: string): boolean {
  return MARKDOWN_RE.test(path) || TEXT_RE.test(path)
}

type PreviewKind = "markdown" | "text"

function previewKind(path: string): PreviewKind {
  return MARKDOWN_RE.test(path) ? "markdown" : "text"
}

/** Cap inline previews; larger files are served through the Download button. */
const MAX_PREVIEW_CHARS = 512 * 1024

// ── Resize state ──────────────────────────────────────────────────────────

const PREVIEW_WIDTH_KEY = "webchat_file_preview_width"
const MIN_WIDTH = 320
const MAX_WIDTH = 760
const DEFAULT_WIDTH = 480

function clampWidth(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_WIDTH
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(n)))
}

/**
 * Resolve an image src inside previewed markdown against the previewed file's
 * location. Absolute URLs/data URIs pass through; absolute local paths and
 * relative paths become /api/media URLs (JWT authed, same as the file itself).
 */
function resolveImageSrc(src: string, filePath: string): string {
  if (!src) return src
  if (/^(?:https?:|data:|blob:|#|\/\/)/i.test(src)) return src
  // Absolute local path → serve directly
  if (src.startsWith("/")) return localMediaUrl(src)
  // Uploaded files: resolve relative to the session's upload directory
  const uploadMatch = filePath.match(/^webchat_uploads\/([^/]+)\/(.+)$/)
  if (uploadMatch) {
    const [, sessionId, rest] = uploadMatch
    const dir = rest.includes("/") ? rest.slice(0, rest.lastIndexOf("/") + 1) : ""
    return mediaFileUrl(sessionId, dir + src)
  }
  // Local absolute file: resolve relative to its directory
  const slash = filePath.lastIndexOf("/")
  const dir = slash >= 0 ? filePath.slice(0, slash + 1) : ""
  return localMediaUrl(dir + src)
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; content: string }
  | { status: "error"; message: string }

export default function FilePreviewPanel({
  file,
  onClose,
}: {
  file: PreviewFile
  onClose: () => void
}) {
  const kind = previewKind(file.path)
  const [state, setState] = useState<LoadState>({ status: "loading" })

  // Resizable width, persisted across sessions
  const [width, setWidth] = useState<number>(() => {
    try {
      return clampWidth(parseInt(localStorage.getItem(PREVIEW_WIDTH_KEY) || "", 10))
    } catch {
      return DEFAULT_WIDTH
    }
  })
  const widthRef = useRef(width)
  const [isDragging, setIsDragging] = useState(false)

  const applyWidth = (n: number) => {
    const c = clampWidth(n)
    widthRef.current = c
    setWidth(c)
  }

  useEffect(() => {
    let cancelled = false
    setState({ status: "loading" })
    fetch(file.url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        if (cancelled) return
        if (text.length > MAX_PREVIEW_CHARS) {
          setState({
            status: "error",
            message: `File is ${(text.length / 1024).toFixed(0)} KB — too large to preview inline. Use Download instead.`,
          })
          return
        }
        setState({ status: "ready", content: text })
      })
      .catch((err) => {
        if (cancelled) return
        setState({
          status: "error",
          message: err instanceof Error ? err.message : "Couldn't load this file. It may have moved or been deleted.",
        })
      })
    return () => {
      cancelled = true
    }
  }, [file.url])

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    setIsDragging(true)
    const startX = e.clientX
    const startW = widthRef.current
    const onMove = (ev: PointerEvent) => {
      // Panel is on the right: moving the cursor left widens it.
      applyWidth(startW + (startX - ev.clientX))
    }
    const onUp = () => {
      setIsDragging(false)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      try {
        localStorage.setItem(PREVIEW_WIDTH_KEY, String(widthRef.current))
      } catch {
        /* storage unavailable — ignore */
      }
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }

  return (
    <motion.div
      initial={{ width: 0 }}
      animate={{ width }}
      exit={{ width: 0 }}
      transition={isDragging ? { duration: 0 } : { type: "tween", duration: 0.3, ease: "easeInOut" }}
      className="h-full overflow-hidden"
    >
      <div
        className="relative flex h-full flex-col border-l border-border/70 bg-background"
        style={{ width }}
      >
        {/* Resize handle — left edge */}
        <div
          onPointerDown={startDrag}
          className={cn(
            "absolute -left-1 top-0 z-10 h-full w-1.5 cursor-col-resize touch-none",
            isDragging ? "bg-primary/50" : "bg-transparent hover:bg-primary/30",
          )}
          title="Drag to resize"
        />

        {/* Header — filename, download, close */}
        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate" title={file.filename}>
              {file.filename}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <a
              href={file.url}
              download={file.filename}
              title="Download file"
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <Download className="size-4" />
            </a>
            <Button variant="ghost" size="icon-sm" onClick={onClose} title="Close panel">
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Source path */}
        <div
          className="truncate border-b border-border/30 px-4 py-1.5 text-[11px] text-muted-foreground/60"
          title={file.path}
        >
          {file.path}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {state.status === "loading" && (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          )}
          {state.status === "error" && (
            <div className="flex flex-col items-start gap-3 py-6">
              <p className="text-sm text-muted-foreground">
                Couldn't preview this file ({state.message}).
              </p>
              <a
                href={file.url}
                download={file.filename}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Download className="size-3.5" />
                Download file
              </a>
            </div>
          )}
          {state.status === "ready" &&
            (kind === "markdown" ? (
              <MarkdownRenderer
                content={state.content}
                rewriteImageSrc={(src) => resolveImageSrc(src, file.path)}
              />
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">
                {state.content}
              </pre>
            ))}
        </div>
      </div>
    </motion.div>
  )
}
