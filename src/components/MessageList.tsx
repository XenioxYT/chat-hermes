import React, { useCallback, useMemo, useState, useEffect, useRef } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  File,
  FileText,
  FileCode,
  FileImage,
  Sparkles,
  User,
  X,
  Eye,
  Star,
  MoreHorizontal,
  Edit3,
  Trash2,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react"
import MarkdownRenderer from "./MarkdownRenderer"
import type { ChatAttachment, ChatInteraction, ChatMessage } from "../api/client"
import { authedFileUrl, localMediaUrl, mediaFileUrl, sendAgentFeedback } from "../api/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogTrigger, DialogTitle, DialogClose } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MessageListProps {
  messages: ChatMessage[]
  sessionId?: string
  onAction?: (interactionId: string, value: string) => Promise<void> | void
  onArtifactSidebar?: (code: string, language: string) => void
  onEdit?: (id: string) => void
  onDelete?: (id: string) => void
  onBookmark?: (id: string) => void
}

interface MediaSegment {
  type: "text" | "media"
  content: string
  path?: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTime(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  })
}

function extractThinking(content: string, explicitThinking?: string) {
  const thinkingParts: string[] = []
  let cleaned = content

  if (explicitThinking?.trim()) {
    thinkingParts.push(explicitThinking.trim())
  }

  const reasoningPrefix = cleaned.match(
    /^\s*💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*([\s\S]*?)```\s*/i,
  )
  if (reasoningPrefix) {
    thinkingParts.push(reasoningPrefix[1].trim())
    cleaned = cleaned.slice(reasoningPrefix[0].length)
  }

  for (const tag of ["think", "thinking", "reasoning", "thought", "REASONING_SCRATCHPAD"]) {
    const pattern = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "gi")
    cleaned = cleaned.replace(pattern, (_match, inner) => {
      if (String(inner).trim()) thinkingParts.push(String(inner).trim())
      return ""
    })
  }

  // Strip tool-call log lines that leak into the message body (webchat only).
  // These look like: 💻 terminal: "cd ~/..." (×2)
  // Matches lines starting with an emoji, a tool name, colon, and quoted args,
  // with an optional (×N) dedup counter.
  cleaned = cleaned.replace(
    /^(?:[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B50}\u{2700}-\u{27BF}]|[\u{1F300}-\u{1F9FF}\u{1FA00}-\u{1FAFF}\u{2300}-\u{23FF}])\s+\w[\w-]*:\s*"[^"]*"(?:\s+\(×\d+\))?\s*$/gimu,
    "",
  )

  // Strip injected file/attachment marker lines like 📎 File: /path
  // These are emoji + label + colon + text injected by the gateway.
  // Broader pattern than the tool-call regex above — matches any
  // emoji followed by a label: text pattern, with or without quotes.
  cleaned = cleaned.replace(
    /^(?:[^\x00-\x7F])\s+\w[\w-]*:\s*.+$/gimu,
    "",
  )

  // Strip MEDIA:/path and emoji-prefixed markers from display content.
  // Uses the same general extension pattern as parseMediaMarkers().
  const cleanExt = '[a-zA-Z][a-zA-Z0-9]{0,9}';
  cleaned = cleaned.replace(
    new RegExp(
      '(?<!`)(?:MEDIA:|🖼️\\s*Image:\\s*|🎬\\s*Video:\\s*|🎵\\s*Audio:\\s*|📄\\s*File:\\s*|📎\\s*File:\\s*)' +
      '(?:https?:\\/\\/(?:\\S+?)\\.' + cleanExt + '(?![\\/\\w.\\-%])' +
      '|(?:[a-zA-Z]:\\\\|~|\\/)(?:[^\\n`]+?)\\.' + cleanExt + '(?![\\/\\w.\\-%:]))',
      'gi'
    ),
    ""
  )

  return {
    content: cleaned.trim(),
    thinking: thinkingParts.join("\n\n").trim(),
  }
}

/** Detect standard image extensions */
function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path)
}

/** Resolve a MEDIA: path to an HTTP URL */
function resolveMediaPath(path: string): string {
  // webchat_uploads/{session}/{filename}
  const uploadMatch = path.match(/^webchat_uploads\/([^/]+)\/(.+)$/)
  if (uploadMatch) {
    return mediaFileUrl(uploadMatch[1], uploadMatch[2])
  }
  // Local absolute path
  if (path.startsWith("/")) {
    return localMediaUrl(path)
  }
  // Fallback: treat as raw URL
  return path
}

/**
 * Strip reasoning blocks from content before media marker detection.
 * Handles 💭 Reasoning: ```...``` prefix and <think>/<reasoning> tags.
 * Returns the cleaned content plus debug info about what was removed.
 */
function stripReasoning(content: string): { cleaned: string; strippedCount: number; strippedLengths: number[] } {
  let c = content
  const strippedLengths: number[] = []

  // Strip 💭 Reasoning: ```...``` prefix
  const reasoningMatch = c.match(
    /^\s*💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*([\s\S]*?)```\s*/i,
  )
  if (reasoningMatch) {
    strippedLengths.push(reasoningMatch[1].trim().length)
    c = c.slice(reasoningMatch[0].length)
  }

  // Strip <think>, <thinking>, <reasoning>, <thought>, <REASONING_SCRATCHPAD> tags
  for (const tag of ["think", "thinking", "reasoning", "thought", "REASONING_SCRATCHPAD"]) {
    const regex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "gi")
    c = c.replace(regex, (_match: string, inner: string) => {
      const trimmed = String(inner).trim()
      if (trimmed) strippedLengths.push(trimmed.length)
      return ""
    })
  }

  return { cleaned: c.trim(), strippedCount: strippedLengths.length, strippedLengths }
}

/** Parse content for MEDIA: markers, splitting into text / media segments */
function parseMediaMarkers(content: string): MediaSegment[] {
  const segments: MediaSegment[] = []
  // Match both MEDIA:/path and emoji-prefixed formats like "🖼️ Image: /path"
  // and "🎬 Video: /path". The emoji patterns are:
  //   🖼️ Image: /path  (images)
  //   🎬 Video: /path  (videos)
  //   🎵 Audio: /path  (audio)
  //   📄 File: /path   (generic files)
  //   📎 File: /path   (generic files, alt emoji)
  // The MEDIA: prefix is the canonical format; emoji patterns are a legacy
  // fallback for platforms that use them.
  // Group 1 = URL rest (after https://), Group 2 = local path.
  // Uses lazy quantifiers + extension anchor to terminate paths at the correct
  // boundary — stops at spaces, emoji, punctuation, etc. after the file extension.
  // Handles file paths with spaces in the filename (e.g. "Screenshot 2026.png").
  // Match any realistic file extension (letter + up to 9 alphanumeric chars)
  // instead of maintaining a fragile allowlist. The negative lookahead after
  // the extension ensures the path is properly terminated (not mid-path).
  const RE_EXT = '[a-zA-Z][a-zA-Z0-9]{0,9}';
  const mediaRegex = new RegExp(
    '(?<!`)' +
    '(?:MEDIA:|🖼️\\s*Image:\\s*|🎬\\s*Video:\\s*|🎵\\s*Audio:\\s*|📄\\s*File:\\s*|📎\\s*File:\\s*)' +
    '(?:' +
      'https?:\\/\\/((?:\\S+?)\\.' + RE_EXT + '(?![\\/\\w.\\-%]))' +
      '|' +
      '((?:[a-zA-Z]:\\\\|~|\\/)(?:[^\\n`]+?)\\.' + RE_EXT + '(?![\\/\\w.\\-%:]))' +
    ')',
    'gui'
  );
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = mediaRegex.exec(content)) !== null) {
    // Group 1 = URL (https?), Group 2 = local path
    const urlPrefix = match[1] || ""
    const pathBase = (match[2] || "").trim()
    const path = urlPrefix + pathBase
    if (!path) continue

    // Determine which pattern matched
    const fullMatch = match[0]
    const markerType = fullMatch.startsWith("MEDIA:") ? "MEDIA:" : "emoji"

    // Text segment before this marker
    if (match.index > lastIndex) {
      const text = content.slice(lastIndex, match.index).trim()
      if (text) segments.push({ type: "text", content: text })
    }
    segments.push({ type: "media", content: "", path })
    console.log(
      `[MEDIA] Marker: ${JSON.stringify(fullMatch)} (type: ${markerType}) → path: ${path}`,
    )
    lastIndex = match.index + match[0].length
  }

  // Trailing text
  if (lastIndex < content.length) {
    const text = content.slice(lastIndex).trim()
    if (text) segments.push({ type: "text", content: text })
  }

  return segments.length > 0 ? segments : [{ type: "text", content }]
}

/** Guess a display filename from a path */
function filenameFromPath(path: string): string {
  const parts = path.replace(/\\\\/g, "/").split("/")
  return parts[parts.length - 1] || "file"
}

// ---------------------------------------------------------------------------
// Thinking segmentation — interleave tool call bubbles within reasoning text
// ---------------------------------------------------------------------------

interface TextSegment {
  type: "text"
  content: string
}

interface ToolCallSegment {
  type: "tool_call"
  interaction: ChatInteraction
}

type ThinkingSegment = TextSegment | ToolCallSegment

/**
 * Parse thinking text into interleaved text + tool call segments.
 *
 * Scans the thinking text line-by-line for lines matching the pattern:
 *   tool_name {json args}
 * and replaces them with ToolCallBubble components using data from the
 * corresponding ChatInteraction (if a match is found).
 */
function parseThinkingSegments(
  thinking: string,
  toolCalls: ChatInteraction[],
): ThinkingSegment[] {
  // Handle empty thinking: if there are tool calls, return them as-is.
  // If no tool calls either, return empty text.
  const hasThinking = thinking?.trim()?.length > 0
  if (!hasThinking) {
    if (toolCalls.length === 0) return [{ type: "text", content: "" }]
    return toolCalls.map((tc) => ({ type: "tool_call" as const, interaction: tc }))
  }
  if (toolCalls.length === 0) return [{ type: "text", content: thinking }]

  // Match tool call invocation lines: word/hyphen name followed by JSON args.
  // Example: `hindsight_recall {"query": "Tom location home city"}`
  const toolCallLineRe = /^([\w-]+)\s+(\{.*\})\s*$/

  const lines = thinking.split("\n")
  const segments: ThinkingSegment[] = []
  let textBuf = ""

  const remainingCalls = [...toolCalls]

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    const match = trimmed.match(toolCallLineRe)

    if (match) {
      const toolName = match[1]
      const rawArgs = match[2]

      // Try to match this line to a real interaction by tool name + content
      const interactionIdx = remainingCalls.findIndex((tc) => {
        const name = tc.title || tc.kind || ""
        if (name !== toolName) return false
        const contentFirst = (tc.content || "").split("\n")[0]?.trim() || ""
        return contentFirst && rawArgs.includes(contentFirst.slice(0, 60))
      })

      if (interactionIdx !== -1) {
        // Flush pending text
        if (textBuf.trim()) {
          segments.push({ type: "text", content: textBuf })
          textBuf = ""
        }

        segments.push({
          type: "tool_call",
          interaction: remainingCalls[interactionIdx],
        })
        remainingCalls.splice(interactionIdx, 1)
      } else {
        textBuf += lines[i] + "\n"
      }
    } else {
      textBuf += lines[i] + "\n"
    }
  }

  if (textBuf.trim()) {
    segments.push({ type: "text", content: textBuf })
  }

  // Append any tool calls that weren't matched inline at the bottom.
  // This handles cases where the thinking text doesn't contain the tool
  // call signature (e.g. different agent output format) — they still appear
  // in the reasoning box, just after the text instead of interleaved.
  for (const tc of remainingCalls) {
    segments.push({ type: "tool_call", interaction: tc })
  }

  return segments
}

// ---------------------------------------------------------------------------
// ImageViewer — lightbox dialog for images with zoom + smooth animation
// ---------------------------------------------------------------------------

function ImageViewer({
  src,
  alt,
  title,
}: {
  src: string
  alt: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const panStart = useRef({ x: 0, y: 0 })
  const containerRef = useRef<HTMLDivElement>(null)

  // Reset zoom when dialog opens
  useEffect(() => {
    if (open) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
    }
  }, [open])

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? -0.1 : 0.1
    setZoom((z) => Math.min(Math.max(z + delta, 1), 5))
  }, [])

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (zoom > 1) {
      setIsPanning(true)
      panStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    }
  }, [zoom, pan])

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (isPanning) {
      setPan({
        x: e.clientX - panStart.current.x,
        y: e.clientY - panStart.current.y,
      })
    }
  }, [isPanning])

  const handlePointerUp = useCallback(() => {
    setIsPanning(false)
  }, [])

  const handleDoubleClick = useCallback(() => {
    setZoom((z) => (z > 1 ? 1 : 2))
  }, [])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="group relative inline-block cursor-pointer overflow-hidden rounded-xl">
          <div className="overflow-hidden rounded-xl">
            <img
              src={src}
              alt={alt}
              className="max-h-48 object-contain bg-muted/30 transition-transform duration-300 ease-out group-hover:scale-[1.05]"
            />
          </div>
          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors duration-300 group-hover:bg-black/20">
            <Eye className="size-6 text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
          </div>
        </button>
      </DialogTrigger>
      <DialogContent
        className="max-w-[95vw] border-0 bg-transparent p-0 shadow-none sm:max-w-[90vw]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        hideDefaultClose
      >
        <DialogTitle className="sr-only">{title || alt || "Image viewer"}</DialogTitle>
        <div
          ref={containerRef}
          className="relative flex h-[90vh] w-[90vw] cursor-zoom-in items-center justify-center overflow-hidden bg-black/80"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        >
          <div className="flex h-[90vh] w-[90vw] items-center justify-center">
            <img
              src={src}
              alt={alt}
              className="max-h-[85vh] max-w-[85vw] object-contain"
              style={{
                transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`,
                transformOrigin: "center center",
                transition: "transform 0.35s cubic-bezier(0.25, 0.1, 0.25, 1)",
                userSelect: "none",
              }}
            />
          </div>
          <div className="absolute right-3 top-3 flex gap-2">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(z + 0.5, 5))}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Zoom in"
            >
              <span className="text-lg font-bold leading-none">+</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1)
                setPan({ x: 0, y: 0 })
              }}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Reset zoom"
            >
              <span className="text-xs font-bold leading-none">1:1</span>
            </button>
            <a
              href={src}
              download={title || alt || "image"}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Download image"
              onClick={(e) => e.stopPropagation()}
            >
              <Download className="size-4" />
            </a>
            <DialogClose className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70">
              <X className="size-4" />
            </DialogClose>
          </div>
          {zoom > 1 && (
            <div className="absolute bottom-3 left-3 rounded-full bg-black/50 px-2 py-1 text-xs text-white backdrop-blur">
              {Math.round(zoom * 100)}%
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// ToolCallBubble — compact inline pill for tool calls
// ---------------------------------------------------------------------------

function ToolCallBubble({ interaction }: { interaction: ChatInteraction }) {
  const [expanded, setExpanded] = useState(false)

  // Build a short arg preview from content (truncated JSON or text)
  const rawContent = interaction.content || ""
  const firstLine = rawContent.split("\n")[0]?.trim() || ""
  const argsPreview =
    firstLine.length > 80 ? firstLine.slice(0, 77) + "..." : firstLine
  const hasDetails = rawContent.length > 0

  const toolName = interaction.title || interaction.kind || "tool"

  return (
    <div className="my-2 rounded-lg border border-border/40 bg-muted/10 px-2.5 py-1.5">
      <button
        type="button"
        onClick={() => hasDetails && setExpanded(!expanded)}
        className={cn(
          "flex w-full items-center gap-2 text-left text-xs",
          hasDetails ? "cursor-pointer hover:opacity-80" : "cursor-default",
        )}
      >
        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary">
          {toolName}
        </span>
        {argsPreview && (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {argsPreview}
          </span>
        )}
        {hasDetails && (
          <ChevronDown
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        )}
      </button>
      {expanded && hasDetails && (
        <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted/30 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
          {rawContent}
        </pre>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ThinkingDisclosure — collapsible panel with auto-scroll + tool call bubbles
// ---------------------------------------------------------------------------

/**
 * Extract a short label for the collapsed thinking header.
 *
 * Rules:
 *  - No blocks + no thinking text → "Thinking..."
 *  - Last block is a tool_call → truncated "[tool_name] [args]" (75 chars)
 *  - Otherwise → a compact preview of the latest reasoning paragraph.
 */

function truncateHead(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  const slice = text.slice(0, maxLen)
  const lastSpace = slice.lastIndexOf(" ")
  if (lastSpace > 0) return slice.slice(0, lastSpace) + "..."
  return slice + "..."
}

/** Render **bold** and *italic* markdown as HTML (no other markdown). */
function renderInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
}

interface ThinkingLabelCandidate {
  text: string
  immediate: boolean
}

const THINKING_LABEL_UPDATE_MS = 1600
const THINKING_LABEL_MIN_CHARS = 48
const THINKING_DONE_LABEL = "Show thinking"

function normalizeLabelText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

function initialThinkingLabel(candidate: ThinkingLabelCandidate, streaming: boolean): string {
  if (!streaming) return THINKING_DONE_LABEL
  if (!candidate.immediate && candidate.text.length < THINKING_LABEL_MIN_CHARS) {
    return "Thinking..."
  }
  return candidate.text
}

/**
 * Build a live preview label for the reasoning disclosure.
 *
 * The label always tracks the reasoning prose — tool calls are not promoted
 * into the preview because they already render as bubbles in the expanded
 * panel and would otherwise cause distracting flickers each time a new tool
 * call lands.
 *
 * Right after a tool call, the newest paragraph can be only a few characters.
 * Rather than sliding a rolling window over the transcript (which produced
 * "...overlap" labels that visually duplicated the previous preview), we hold
 * on to the most recent *complete* paragraph until the new one is substantial.
 */
function extractThinkingLabel(thinking: string, blocks?: any[], streaming = true): ThinkingLabelCandidate {
  if (!streaming) {
    return { text: THINKING_DONE_LABEL, immediate: true }
  }

  // Concatenate every text block (in order) so paragraph history survives the
  // tool-call boundaries that split the reasoning into fresh blocks.
  let combined = ""
  if (blocks && blocks.length > 0) {
    for (const block of blocks) {
      if (block?.type === "text" && block?.content) {
        if (combined) combined += "\n\n"
        combined += block.content
      }
    }
  }
  if (!combined) combined = thinking || ""

  const paragraphs = combined
    .split(/\n\n+/)
    .map((p) => normalizeLabelText(p))
    .filter(Boolean)

  if (paragraphs.length === 0) {
    return { text: "Thinking...", immediate: false }
  }

  const latest = paragraphs[paragraphs.length - 1]
  if (latest.length >= THINKING_LABEL_MIN_CHARS) {
    return { text: truncateHead(latest, 75), immediate: false }
  }

  // Latest paragraph is still partial — keep showing the most recent
  // paragraph that already has enough substance, so the label never devolves
  // into a single-word fragment or an ellipsis-prefixed overlap.
  for (let i = paragraphs.length - 2; i >= 0; i--) {
    if (paragraphs[i].length >= THINKING_LABEL_MIN_CHARS) {
      return { text: truncateHead(paragraphs[i], 75), immediate: false }
    }
  }

  // No paragraph has reached the minimum yet — show whatever we have.
  return { text: truncateHead(latest, 75), immediate: false }
}

const ThinkingDisclosure = React.memo(function ThinkingDisclosure({
  thinking,
  streaming,
  interactions,
  blocks,
}: {
  thinking: string
  streaming: boolean
  interactions?: ChatInteraction[]
  blocks?: any[]
}) {
  const [open, setOpen] = useState(false)
  const labelCandidate = useMemo(
    () => extractThinkingLabel(thinking, blocks, streaming),
    [thinking, blocks, streaming],
  )
  const [displayedLabel, setDisplayedLabel] = useState(() =>
    initialThinkingLabel(labelCandidate, streaming),
  )
  const displayedLabelRef = useRef(initialThinkingLabel(labelCandidate, streaming))
  const pendingLabelRef = useRef(labelCandidate)
  const labelTimerRef = useRef<number | null>(null)
  const lastLabelUpdateRef = useRef(0)

  // Auto-scroll for the thinking container — same pattern as main chat
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)

  useEffect(() => {
    displayedLabelRef.current = displayedLabel
  }, [displayedLabel])

  useEffect(() => {
    return () => {
      if (labelTimerRef.current !== null) {
        window.clearTimeout(labelTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    pendingLabelRef.current = labelCandidate
    if (displayedLabelRef.current === labelCandidate.text) return
    if (
      streaming &&
      !labelCandidate.immediate &&
      displayedLabelRef.current === "Thinking..." &&
      labelCandidate.text.length < THINKING_LABEL_MIN_CHARS
    ) {
      return
    }

    const applyPendingLabel = () => {
      labelTimerRef.current = null
      const nextLabel = pendingLabelRef.current.text
      if (displayedLabelRef.current !== nextLabel) {
        displayedLabelRef.current = nextLabel
        setDisplayedLabel(nextLabel)
      }
      lastLabelUpdateRef.current = Date.now()
    }

    // Apply immediately when:
    //  - the agent has stopped streaming (final state)
    //  - the candidate explicitly wants to bypass throttling
    //  - this is the first non-empty label for this message
    if (!streaming || labelCandidate.immediate || lastLabelUpdateRef.current === 0) {
      if (labelTimerRef.current !== null) {
        window.clearTimeout(labelTimerRef.current)
        labelTimerRef.current = null
      }
      applyPendingLabel()
      return
    }

    const elapsed = Date.now() - lastLabelUpdateRef.current
    const remaining = THINKING_LABEL_UPDATE_MS - elapsed
    if (remaining <= 0) {
      if (labelTimerRef.current !== null) {
        window.clearTimeout(labelTimerRef.current)
        labelTimerRef.current = null
      }
      applyPendingLabel()
    } else if (labelTimerRef.current === null) {
      labelTimerRef.current = window.setTimeout(applyPendingLabel, remaining)
    }
  }, [labelCandidate, streaming])

  // Scroll listener: track if user is near the bottom of the thinking container
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const handler = () => {
      isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
    }
    el.addEventListener("scroll", handler, { passive: true })
    return () => el.removeEventListener("scroll", handler)
  }, [])

  // Auto-scroll when new thinking content or tool-call blocks arrive during streaming.
  useEffect(() => {
    if (streaming && open && scrollRef.current && isNearBottomRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [thinking, blocks, streaming, open])

  // Filter for tool_call interactions
  const toolCalls = interactions?.filter((i) => i.kind === "tool_call") || []

  // Use streaming blocks if available (chronologically ordered), otherwise parse
  const segments = useMemo(() => {
    if (blocks && blocks.length > 0) {
      return blocks
    }
    return parseThinkingSegments(thinking, toolCalls)
  }, [blocks, thinking, toolCalls])

  // No content at all — hide the component
  if (!segments.some((s) => s.type === "text" && s.content.trim()) && toolCalls.length === 0) {
    return null
  }

  return (
    <div className="glass glass-edge mb-3 rounded-xl">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground"
        aria-expanded={open}
      >
        <Sparkles className={cn("size-4 shrink-0 transition-colors duration-300", streaming && "text-primary")} />
        {streaming && (
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>
        )}
        <span className="relative min-w-0 flex-1 overflow-hidden">
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={displayedLabel}
              className={cn("block truncate", streaming && "thinking-gradient")}
              initial={{ opacity: 0, y: 5, filter: "blur(3px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -5, filter: "blur(3px)" }}
              transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
              dangerouslySetInnerHTML={{
                __html: renderInlineMarkdown(displayedLabel),
              }}
            />
          </AnimatePresence>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-250", open ? "rotate-180" : "-rotate-90")} />
      </button>
      <div className={cn("grid transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div className="min-h-0 overflow-hidden">
            <div
              ref={scrollRef}
              className="max-h-[33vh] overflow-y-auto overscroll-contain border-t border-border/50 px-3 py-3 font-mono text-xs leading-5 text-muted-foreground"
            >
          {segments.map((seg, i) => {
            if (seg.type === "text") {
              return (
                <pre key={i} className="inline m-0 p-0 bg-transparent border-0 text-inherit whitespace-pre-wrap font-mono text-xs leading-5">
                  {seg.content}
                </pre>
              )
            }
            return (
              <div key={`tc-${i}`} className="mx-0">
                <ToolCallBubble interaction={seg.interaction} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  </div>
)
})

// ---------------------------------------------------------------------------
// InlineMediaRenderer — renders MEDIA: markers inline in the text flow
// ---------------------------------------------------------------------------
// InlineMediaRenderer — renders MEDIA: markers inline in the text flow
const InlineMediaRenderer = React.memo(function InlineMediaRenderer({
  segments,
  onArtifactSidebar,
}: {
  segments: MediaSegment[]
  onArtifactSidebar?: (code: string, language: string) => void
}) {
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type === "text") {
          return (
            <MarkdownRenderer key={`text-${idx}`} content={seg.content} onArtifactSidebar={onArtifactSidebar} />
          )
        }
        const path = seg.path || ""
        const resolvedUrl = resolveMediaPath(path)
        const filename = filenameFromPath(path)
        const isImage = isImagePath(path)

        if (isImage) {
          return <ImageViewer key={`media-${idx}`} src={resolvedUrl} alt={filename} title={filename} />
        }

        // Non-image file: compact pill
        return (
          <a
            key={`media-${idx}`}
            href={resolvedUrl}
            target="_blank"
            rel="noreferrer"
            className="my-1.5 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1 text-xs text-foreground no-underline shadow-xs transition-colors hover:bg-accent"
          >
            <File className="size-3 shrink-0 text-muted-foreground" />
            <span className="truncate max-w-[200px]">{filename}</span>
            <Download className="size-3 shrink-0 text-muted-foreground" />
          </a>
        )
      })}
    </>
  )
})

// ---------------------------------------------------------------------------
// MessageActions — copy, MD, edit, delete, bookmark
// ---------------------------------------------------------------------------

function MessageActions({
  message,
  onEdit,
  onDelete,
  onBookmark,
  isBookmarked,
}: {
  message: ChatMessage
  onEdit?: (id: string) => void
  onDelete?: (id: string) => void
  onBookmark?: (id: string) => void
  isBookmarked?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [copiedMd, setCopiedMd] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [menuOpen])

  const handleCopy = async () => {
    await navigator.clipboard.writeText(message.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(message.content)
    setCopiedMd(true)
    setTimeout(() => setCopiedMd(false), 1500)
  }

  return (
    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
      {message.token_usage && (
        (() => {
          const tu = message.token_usage
          const inputTok = tu.input_tokens || tu.input || 0
          const outputTok = tu.output_tokens || tu.output || 0
          const totalTok = tu.total_tokens || tu.total || inputTok + outputTok
          const cost = tu.estimated_cost_usd || tu.cost || 0
          // Estimate TPS from output tokens and wall-clock duration
          const tps = outputTok > 0 && tu.duration_ms ? Math.round(outputTok / (tu.duration_ms / 1000)) : 0
          return (
            <span
              className="mr-1 inline-flex items-center gap-1.5 text-[10px] text-muted-foreground/50"
              title={`Input: ${inputTok.toLocaleString()} · Output: ${outputTok.toLocaleString()} · Total: ${totalTok.toLocaleString()}${cost > 0 ? ` · Cost: $${cost.toFixed(4)}` : ""}${tps > 0 ? ` · Est. TPS: ${tps}` : ""}`}
            >
              <span className="tabular-nums">{totalTok.toLocaleString()} tok</span>
              {inputTok > 0 && outputTok > 0 && (
                <>
                  <span className="inline-flex items-center gap-0.5">
                    <span className="text-[8px] uppercase tracking-wider text-muted-foreground/40">in</span>
                    <span className="tabular-nums font-medium text-primary/70">{inputTok.toLocaleString()}</span>
                  </span>
                  <span className="text-muted-foreground/20">·</span>
                  <span className="inline-flex items-center gap-0.5">
                    <span className="text-[8px] uppercase tracking-wider text-muted-foreground/40">out</span>
                    <span className="tabular-nums font-medium text-secondary/70">{outputTok.toLocaleString()}</span>
                  </span>
                </>
              )}
              {cost > 0 && (
                <span className="tabular-nums text-emerald-500/70">
                  ${cost.toFixed(4)}
                </span>
              )}
              {tps > 0 && (
                <span className="tabular-nums text-primary/60">
                  {tps} t/s
                </span>
              )}
            </span>
          )
        })()
      )}
      <Button variant="ghost" size="icon-xs" onClick={handleCopy} title="Copy message">
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </Button>
      <Button variant="ghost" size="icon-xs" onClick={handleCopyMarkdown} title="Copy as markdown">
        {copiedMd ? <Check className="size-3" /> : <span className="text-[9px] font-mono font-bold">MD</span>}
      </Button>
      {onBookmark && (
        <Button variant="ghost" size="icon-xs" onClick={() => onBookmark(message.id)} title={isBookmarked ? "Remove bookmark" : "Bookmark message"}>
          <Star className={cn("size-3", isBookmarked ? "fill-yellow-500 text-yellow-500" : "")} />
        </Button>
      )}
      {(onEdit || onDelete) && (
        <div className="relative" ref={menuRef}>
          <Button variant="ghost" size="icon-xs" onClick={() => setMenuOpen((v) => !v)} title="More actions">
            <MoreHorizontal className="size-3" />
          </Button>
          <AnimatePresence>
            {menuOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: -4 }}
                transition={{ duration: 0.12 }}
                className="absolute right-0 top-full z-50 mt-1 w-36 overflow-hidden rounded-lg border border-border/50 bg-popover shadow-lg backdrop-blur-xl"
              >
                {onEdit && (
                  <button
                    type="button"
                    onClick={() => { onEdit(message.id); setMenuOpen(false) }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-xs text-foreground transition-colors hover:bg-accent"
                  >
                    <Edit3 className="size-3" />
                    Edit
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => { onDelete(message.id); setMenuOpen(false) }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-xs text-destructive transition-colors hover:bg-destructive/10"
                  >
                    <Trash2 className="size-3" />
                    Delete
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// InteractionPanel — action-panel interactions (unchanged)
// ---------------------------------------------------------------------------

function InteractionPanel({
  interaction,
  onAction,
  onArtifactSidebar,
}: {
  interaction: ChatInteraction
  onAction?: (interactionId: string, value: string) => Promise<void> | void
  onArtifactSidebar?: (code: string, language: string) => void
}) {
  const [pendingValue, setPendingValue] = useState<string | null>(null)
  const [freeText, setFreeText] = useState("")
  const [showResolved, setShowResolved] = useState(false)

  const handleClick = async (value: string) => {
    if (!onAction || interaction.disabled) return
    setPendingValue(value)
    try {
      await onAction(interaction.id, value)
      setFreeText("")
    } finally {
      setPendingValue(null)
    }
  }

  const handleFreeTextSubmit = async () => {
    const trimmed = freeText.trim()
    if (!trimmed || !onAction || interaction.disabled) return
    setPendingValue(trimmed)
    try {
      await onAction(interaction.id, trimmed)
      setFreeText("")
    } finally {
      setPendingValue(null)
    }
  }

  // Skip tool_call interactions — they are rendered inside ThinkingDisclosure
  if (interaction.kind === "tool_call") return null

  // Check if this interaction has a free-text control (value === "__open__")
  const openControl = interaction.controls.find(c => c.value === "__open__")
  const choiceControls = interaction.controls.filter(c => c.value !== "__open__")

  // Resolved state: show compact toggle
  if (interaction.disabled) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setShowResolved((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-border/40 bg-card/30 px-3 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-card/60 hover:text-foreground"
        >
          <ChevronDown
            className={cn(
              "size-3 transition-transform duration-200",
              showResolved && "rotate-180",
            )}
          />
          {interaction.title || "Clarification"} resolved
          {interaction.selected && (
            <span className="text-muted-foreground/50">· {interaction.selected}</span>
          )}
        </button>
        <AnimatePresence>
          {showResolved && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden"
            >
              <div className="mt-2 rounded-xl border border-border/70 bg-card p-3 shadow-sm">
                {interaction.content && (
                  <div className="text-sm">
                    <MarkdownRenderer content={interaction.content} onArtifactSidebar={onArtifactSidebar} />
                  </div>
                )}
                {interaction.selected && (
                  <div className="mt-2 text-xs text-muted-foreground">
                    Your answer: <span className="font-medium text-foreground">{interaction.selected}</span>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    )
  }

  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-card p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium text-foreground">{interaction.title}</div>
          {interaction.selected && (
            <div className="text-xs text-muted-foreground">
              Selected: {interaction.selected}
            </div>
          )}
        </div>
        <Badge variant={interaction.disabled ? "secondary" : "outline"}>
          {interaction.disabled ? "resolved" : "action needed"}
        </Badge>
      </div>
      {interaction.content && (
        <div className="mb-3 text-sm">
          <MarkdownRenderer content={interaction.content} onArtifactSidebar={onArtifactSidebar} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {choiceControls.map((control) => (
          <Button
            key={`${interaction.id}-${control.value}-${control.label}`}
            variant={control.variant || "secondary"}
            size="sm"
            disabled={interaction.disabled || control.disabled || pendingValue !== null}
            onClick={() => handleClick(control.value)}
          >
            {pendingValue === control.value ? "Working..." : control.label}
          </Button>
        ))}
        {openControl && !interaction.disabled && (
          <div className="flex w-full gap-2 mt-1">
            <input
              type="text"
              placeholder={openControl.label || "Type your answer..."}
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleFreeTextSubmit()
              }}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              disabled={pendingValue !== null}
              autoFocus
            />
            <Button
              size="sm"
              disabled={!freeText.trim() || pendingValue !== null}
              onClick={handleFreeTextSubmit}
            >
              {pendingValue ? "Working..." : "Send"}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// AttachmentList — images as thumbnails (clickable), other files as pills
// ---------------------------------------------------------------------------

function AttachmentList({ attachments }: { attachments?: ChatAttachment[] }) {
  if (!attachments?.length) return null

  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {attachments.map((attachment, index) => {
        const isImage = attachment.type?.startsWith("image/")
        const url = attachment.url.startsWith("blob:")
          ? attachment.url
          : authedFileUrl(attachment.url)

        if (isImage) {
          return (
            <ImageViewer
              key={`${attachment.name}-${index}`}
              src={url}
              alt={attachment.name}
              title={attachment.name}
            />
          )
        }

        // Non-image: compact pill with size and type icon
        const ext = (attachment.name || "").split(".").pop()?.toLowerCase() || ""
        const isPdf = ext === "pdf"
        const isCode = ["js", "ts", "tsx", "jsx", "py", "go", "rs", "java", "cpp", "c", "rb", "php", "swift", "kt", "scala", "sql", "sh", "yaml", "yml", "json", "xml", "toml", "css", "scss", "less", "html", "md"].includes(ext)
        const FileIcon = isPdf ? FileText : isCode ? FileCode : File

        return (
          <a
            key={`${attachment.name}-${index}`}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1 text-xs text-foreground no-underline shadow-xs transition-colors hover:bg-accent"
          >
            {isPdf ? (
              <FileText className="size-3 shrink-0 text-destructive/70" />
            ) : isCode ? (
              <FileCode className="size-3 shrink-0 text-primary/70" />
            ) : (
              <File className="size-3 shrink-0 text-muted-foreground" />
            )}
            {ext && (
              <span className="shrink-0 rounded bg-muted/50 px-1 text-[9px] font-medium uppercase text-muted-foreground/70">
                {ext}
              </span>
            )}
            <span className="truncate max-w-[160px]">{attachment.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {Math.max(1, Math.round((attachment.size || 0) / 1024))} KB
            </span>
            <Download className="size-3 shrink-0 text-muted-foreground" />
          </a>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// MessageRow — renders a single message
// ---------------------------------------------------------------------------

function MessageRow({
  message,
  sessionId,
  onAction,
  onArtifactSidebar,
  onEdit,
  onDelete,
  onBookmark,
  messageIndex,
}: {
  message: ChatMessage
  sessionId?: string
  onAction?: (interactionId: string, value: string) => Promise<void> | void
  onArtifactSidebar?: (code: string, language: string) => void
  onEdit?: (id: string) => void
  onDelete?: (id: string) => void
  onBookmark?: (id: string) => void
  messageIndex?: number
}) {
  const isUser = message.role === "user"
  const isStreaming = message.streaming === true
  const parsed = useMemo(
    () => extractThinking(message.content, message.thinking),
    [message.content, message.thinking],
  )

  // Parse MEDIA: markers out of the message content, excluding reasoning blocks.
  // Reasoning is stripped first so that internal MEDIA references in thinking
  // text don't produce false-positive attachment pills.
  const contentForMedia = useMemo(() => {
    const raw = message.content || ""
    const { cleaned } = stripReasoning(raw)
    return cleaned
  }, [message.content])
  const mediaSegments = useMemo(
    () => parseMediaMarkers(contentForMedia),
    [contentForMedia],
  )
  // Text-only content for copy (strip MEDIA markers and emoji-prefixed markers)
  const textOnlyContent = useMemo(
    () => parsed.content.replace(/^(?:MEDIA:|🖼️\s*Image:\s*|🎬\s*Video:\s*|🎵\s*Audio:\s*|📄\s*File:\s*|📎\s*File:\s*).+$/gm, "").trim(),
    [parsed.content],
  )

  if (isUser) {
    return (
      <motion.article
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 280, damping: 24 }}
      className="group flex justify-end px-4 py-3"
    >
      <div className="flex max-w-[85%] flex-col items-end gap-2 sm:max-w-[72%]">
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-6 text-primary-foreground shadow-sm">
          <AttachmentList attachments={message.attachments} />
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
        <div className="flex items-center gap-2 pr-1 text-xs text-muted-foreground">
          <span>{formatTime(message.timestamp)}</span>
          <MessageActions message={{ ...message, content: textOnlyContent }} onEdit={onEdit} onDelete={onDelete} onBookmark={onBookmark} isBookmarked={message.bookmarked} />
        </div>
      </div>
    </motion.article>
    )
  }

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 22 }}
      className="group px-4 py-4"
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="secondary" className="border border-border/60 bg-card/50 text-foreground backdrop-blur">
            Hermes
          </Badge>
          <span className="text-xs text-muted-foreground">{formatTime(message.timestamp)}</span>
          {isStreaming && <span className="text-xs text-primary/70">streaming</span>}
          {!isStreaming && message.model && (
            <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground/60 border-border/30 px-1.5 py-0">
              {message.model}
            </Badge>
          )}
        </div>
        <div className="min-w-0">
          <ThinkingDisclosure
            thinking={parsed.thinking}
            streaming={isStreaming}
            interactions={message.interactions}
            blocks={(message as any).blocks}
          />
          <AttachmentList attachments={message.attachments} />
          {mediaSegments.length > 0 && mediaSegments.some((s) => s.type === "text" || s.type === "media") ? (
            <InlineMediaRenderer segments={mediaSegments} onArtifactSidebar={onArtifactSidebar} />
          ) : null}
          {message.interactions
            ?.filter((i) => i.kind !== "tool_call")
            .map((interaction) => (
              <InteractionPanel
                key={interaction.id}
                interaction={interaction}
                onAction={onAction}
                onArtifactSidebar={onArtifactSidebar}
              />
            ))}
          <div className="mt-2 flex items-center gap-2">
            <MessageActions message={{ ...message, content: textOnlyContent }} onEdit={onEdit} onDelete={onDelete} onBookmark={onBookmark} isBookmarked={message.bookmarked} />
            {sessionId === "agent:main" && !isUser && !isStreaming && (
              <AgentFeedback messageId={message.id} />
            )}
          </div>
        </div>
      </div>
    </motion.article>
  )
}

// ---------------------------------------------------------------------------
// AgentFeedback — thumbs up/down for proactive messages
// ---------------------------------------------------------------------------

function AgentFeedback({ messageId }: { messageId: string }) {
  const [feedback, setFeedback] = useState<"thumbs_up" | "thumbs_down" | null>(null)
  const [sending, setSending] = useState(false)

  const handleFeedback = async (type: "thumbs_up" | "thumbs_down") => {
    if (sending || feedback === type) return
    setSending(true)
    try {
      await sendAgentFeedback(messageId, type, {
        source: "agent:main",
        user_agent: navigator.userAgent,
      })
      setFeedback(type)
    } catch {
      // silently fail — feedback is best-effort
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="ml-auto flex items-center gap-0.5">
      <button
        type="button"
        onClick={() => handleFeedback("thumbs_up")}
        disabled={sending}
        className={cn(
          "flex size-6 items-center justify-center rounded-md transition-colors",
          feedback === "thumbs_up"
            ? "bg-primary/20 text-primary"
            : "text-muted-foreground/40 opacity-0 hover:opacity-100 group-hover:opacity-100 hover:text-muted-foreground/70",
        )}
        title="This was useful / well-timed"
      >
        <ThumbsUp className="size-3" />
      </button>
      <button
        type="button"
        onClick={() => handleFeedback("thumbs_down")}
        disabled={sending}
        className={cn(
          "flex size-6 items-center justify-center rounded-md transition-colors",
          feedback === "thumbs_down"
            ? "bg-destructive/20 text-destructive"
            : "text-muted-foreground/40 opacity-0 hover:opacity-100 group-hover:opacity-100 hover:text-muted-foreground/70",
        )}
        title="This was not useful / poorly timed"
      >
        <ThumbsDown className="size-3" />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// MessageList — the main exported component
// ---------------------------------------------------------------------------

export default React.memo(function MessageList({ messages, sessionId, onAction, onArtifactSidebar, onEdit, onDelete, onBookmark }: MessageListProps) {
  if (messages.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-border bg-card shadow-sm">
          <User className="size-5 text-muted-foreground" />
        </div>
        <p className="text-sm text-muted-foreground">Send a message to start</p>
      </div>
    )
  }

  return (
    <div className="pb-4">
      <AnimatePresence mode="popLayout">
        {messages.map((msg, idx) => (
          <MessageRow
            key={msg.id || `${msg.role}-${idx}`}
            message={msg}
            sessionId={sessionId}
            onAction={onAction}
            onArtifactSidebar={onArtifactSidebar}
            onEdit={onEdit}
            onDelete={onDelete}
            onBookmark={onBookmark}
            messageIndex={idx}
          />
        ))}
      </AnimatePresence>
    </div>
  )
})
