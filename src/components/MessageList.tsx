import React, { useCallback, useMemo, useState, useEffect, useRef, useTransition, useLayoutEffect } from "react"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"
import { useMenuKeyboard } from "@/lib/menuKeys"
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  File,
  FileText,
  FileCode,
  FileImage,
  Globe,
  Image as ImageIcon,
  Layers,
  MousePointerClick,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  User,
  Wrench,
  Eye,
  Star,
  MoreHorizontal,
  Edit3,
  Trash2,
  ThumbsUp,
  ThumbsDown,
  Volume2,
  VolumeX,
  Loader2,
  Square,
  SquareCheckBig,
  SquarePen,
  SquareOff,
  ListChecks,
  ListTodo,
} from "lucide-react"
import MarkdownRenderer from "./LazyMarkdownRenderer"
import type { Source } from "@/lib/sources"
import { orderSourcesByCitations } from "@/lib/sources"
import ReasoningMarkdown from "./ReasoningMarkdown"
import type { ChatAttachment, ChatInteraction, ChatMessage, MessageExtras, ResponseVariant, TodoItem } from "../api/client"
import { authedFileUrl, fetchMessageExtras, localMediaUrl, mediaFileUrl } from "../api/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { nativeBridge, nativeCapabilities } from "@/lib/native"
import { cn } from "@/lib/utils"
import SourcesPanel from "./SourcesPanel"
import LightboxViewer from "./LightboxViewer"
import SubagentPanel from "./SubagentPanel"
import { isPreviewableFile, type PreviewFile } from "./FilePreviewPanel"


// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// User messages longer than this many characters render collapsed with a
// "Show full message" toggle.
const USER_MESSAGE_COLLAPSE_CHARS = 500

interface MessageListProps {
  messages: ChatMessage[]
  sessionId?: string
  onAction?: (interactionId: string, value: string) => Promise<void> | void
  onArtifactSidebar?: (code: string, language: string, title?: string) => void
  /** Called when a ```suggestions chip is clicked — fills the composer */
  onSuggestionClick?: (text: string) => void
  /** Fallback thought-timer start (epoch ms) for rows with no preceding user
   *  message in this list — used for the streaming placeholder, which ChatPage
   *  renders as its own single-message list. Derives from the persisted
   *  user-message timestamp so the live timer matches across tabs/refreshes. */
  timerStartMs?: number
  onPreviewFile?: (file: PreviewFile) => void
  onEdit?: (id: string) => void
  onDelete?: (id: string) => void
  onBookmark?: (id: string) => void
  scrollToMessageId?: string | null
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
  } else {
    // Legacy fallback: no explicit thinking field — extract reasoning from
    // content instead.  This path exists for old messages persisted before
    // the gateway started streaming reasoning via send_reasoning().
    // Modern messages (with response variants) always have a thinking field
    // that is the complete accumulated reasoning for the entire turn.
    // Extracting from content would produce inconsistent reasoning across
    // variant tabs because each variant has different content.
    const reasoningBlocks = cleaned.match(
      /💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*([\s\S]*?)```\s*/gi,
    )
    if (reasoningBlocks) {
      for (const block of reasoningBlocks) {
        const innerMatch = block.match(/```(?:\w+)?\s*([\s\S]*?)```/)
        if (innerMatch && innerMatch[1].trim()) thinkingParts.push(innerMatch[1].trim())
      }
      cleaned = cleaned.replace(
        /💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*[\s\S]*?```\s*/gi,
        "",
      )
    }

    // Also extract inline <think>/<thinking>/<reasoning>/<thought> tags
    // from content — only when there's no explicit thinking field.
    for (const tag of ["think", "thinking", "reasoning", "thought", "REASONING_SCRATCHPAD"]) {
      const pattern = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "gi")
      cleaned = cleaned.replace(pattern, (_match, inner) => {
        if (String(inner).trim()) thinkingParts.push(String(inner).trim())
        return ""
      })
    }
  }

  // Strip text-based tool call invocations: **tool_name**\n{...}
  // These are the opencode-go text tool calling format where the model
  // outputs tool calls as inline text rather than structured tool_calls.
  // The pattern is: **tool_name** on one line, followed by JSON args on the next.
  cleaned = cleaned.replace(
    /\*\*[\w-]+\*\*\s*\n\{[^\n]*\}/g,
    "",
  )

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

/** Detect standard image extensions, ignoring URL query strings/fragments. */
function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)(?:[?#].*)?$/i.test(path)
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

  // Strip 💭 Reasoning: ```...``` anywhere in content (not just prefix)
  const reasoningMatches = c.match(
    /💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*([\s\S]*?)```\s*/gi,
  )
  if (reasoningMatches) {
    for (const block of reasoningMatches) {
      const inner = block.match(/```(?:\w+)?\s*([\s\S]*?)```/)
      if (inner && inner[1].trim()) strippedLengths.push(inner[1].trim().length)
    }
    c = c.replace(
      /💭\s*\*\*Reasoning:\*\*\s*```(?:\w+)?\s*[\s\S]*?```\s*/gi,
      "",
    )
  }

  // Strip text-based tool calls: **tool_name**\n{...}
  c = c.replace(/\*\*[\w-]+\*\*\s*\n\{[^\n]*\}/g, "")

  // Strip 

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

    // Text segment before this marker
    if (match.index > lastIndex) {
      const text = content.slice(lastIndex, match.index).trim()
      if (text) segments.push({ type: "text", content: text })
    }
    segments.push({ type: "media", content: "", path })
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
  const cleanPath = path.split(/[?#]/, 1)[0]
  const parts = cleanPath.replace(/\\\\/g, "/").split("/")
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
// ImageCarousel — adjacent image markers share one navigable viewer
// ---------------------------------------------------------------------------

interface ImageItem {
  src: string
  alt: string
  title?: string
}

function ImageCarousel({ items }: { items: ImageItem[] }) {
  const [index, setIndex] = useState(0)
  const [dragging, setDragging] = useState(false)
  const currentIndex = Math.min(Math.max(index, 0), Math.max(items.length - 1, 0))
  const current = items[currentIndex]
  const galleryRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerX: number; scrollLeft: number } | null>(null)
  const suppressClickRef = useRef(false)

  if (!current) return null

  const hasMultiple = items.length > 1
  const preventNativeDrag = (event: React.DragEvent<HTMLImageElement>) => event.preventDefault()
  const setPrevious = () => setIndex((value) => Math.max(0, value - 1))
  const setNext = () => setIndex((value) => Math.min(items.length - 1, value + 1))

  const handleGalleryPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return
    const element = galleryRef.current
    if (!element) return
    dragRef.current = { pointerX: event.clientX, scrollLeft: element.scrollLeft }
    suppressClickRef.current = false
    setDragging(false)
  }

  const handleGalleryPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current
    const element = galleryRef.current
    if (!start || !element) return
    const delta = event.clientX - start.pointerX
    if (Math.abs(delta) > 4) {
      suppressClickRef.current = true
      setDragging(true)
      if (!element.hasPointerCapture(event.pointerId)) element.setPointerCapture(event.pointerId)
      event.preventDefault()
    }
    element.scrollLeft = start.scrollLeft - delta
  }

  const finishGalleryPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = galleryRef.current
    dragRef.current = null
    setDragging(false)
    if (element?.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
  }

  const handleGalleryClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    event.preventDefault()
    event.stopPropagation()
    suppressClickRef.current = false
  }

  return (
    <div className="my-1 mb-5 max-w-full not-prose">
      <div
        ref={galleryRef}
        role="group"
        aria-label={`${items.length} image${items.length === 1 ? "" : "s"}`}
        className={cn(
          "flex min-h-36 w-full max-w-full flex-nowrap gap-0.5 overflow-x-auto overscroll-x-contain py-0.5 touch-pan-y sm:gap-1 xl:min-h-44",
          "[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        onPointerDown={handleGalleryPointerDown}
        onPointerMove={handleGalleryPointerMove}
        onPointerUp={finishGalleryPointer}
        onPointerCancel={finishGalleryPointer}
        onClickCapture={handleGalleryClickCapture}
      >
        {items.map((item, itemIndex) => (
          <div
            key={`${item.src}-${itemIndex}`}
            className="relative h-auto max-h-64 w-32 shrink-0 overflow-hidden rounded-xl border border-border/60 bg-muted/30 sm:w-[calc((100%-0.5rem)/3)] sm:shrink-0"
            style={{ aspectRatio: "5 / 4" }}
          >
            <LightboxViewer
              title={current.title || current.alt || "Image viewer"}
              contentKey={current.src}
              onPrevious={hasMultiple ? setPrevious : undefined}
              onNext={hasMultiple ? setNext : undefined}
              canPrevious={hasMultiple && currentIndex > 0}
              canNext={hasMultiple && currentIndex < items.length - 1}
              counter={hasMultiple ? `${currentIndex + 1} of ${items.length}` : undefined}
              trigger={
                <button
                  type="button"
                  onClick={() => setIndex(itemIndex)}
                  className="group h-full w-full overflow-hidden rounded-[inherit] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
                  aria-label={`Open image details for ${item.title || item.alt || `image ${itemIndex + 1}`}`}
                >
                  <img
                    src={item.src}
                    alt={item.alt}
                    draggable={false}
                    onDragStart={preventNativeDrag}
                    className="block h-full w-full select-none object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  {hasMultiple && itemIndex === items.length - 1 && (
                    <span className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-end">
                      <span className="rounded-full bg-black/55 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                        {items.length}
                      </span>
                    </span>
                  )}
                </button>
              }
              toolbar={
                <a
                  href={current.src}
                  download={current.title || current.alt || "image"}
                  className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80"
                  title="Download image"
                  aria-label="Download image"
                >
                  <Download className="size-4" />
                </a>
              }
            >
              <img
                src={current.src}
                alt={current.alt}
                draggable={false}
                onDragStart={preventNativeDrag}
                className="block max-h-[calc(100dvh-6rem)] max-w-[calc(100vw-2rem)] object-contain"
              />
            </LightboxViewer>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ToolCallBubble — compact tool call with expandable arguments + result
// ---------------------------------------------------------------------------

function parseEmbeddedJson(value: unknown): unknown {
  let current = value
  for (let depth = 0; depth < 2; depth += 1) {
    if (typeof current !== "string") break
    const candidate = current.trim()
    if (!candidate) break
    try {
      const parsed = JSON.parse(candidate)
      if (typeof parsed === "string" && parsed === current) break
      current = parsed
    } catch {
      break
    }
  }
  return current
}

function formatToolValue(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

function compactToolValue(value: unknown, maxLength = 80): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "")
  if (!text) return ""
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

type ToolRecord = Record<string, unknown>

function isToolRecord(value: unknown): value is ToolRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasToolValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

function toolFieldLabel(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function normalizeToolResult(value: unknown): unknown {
  const parsed = parseEmbeddedJson(value)
  if (!isToolRecord(parsed)) return parsed

  const normalized = { ...parsed }
  for (const key of ["output", "stdout", "stderr", "error"]) {
    if (key in normalized) normalized[key] = parseEmbeddedJson(normalized[key])
  }
  return normalized
}

function markdownTextValue(value: unknown): { key: string; text: string } | null {
  if (typeof value === "string") return { key: "content", text: value }
  if (!Array.isArray(value)) return null

  const textParts = value.map((part) => {
    if (!isToolRecord(part) || typeof part.text !== "string") return null
    return part.text
  })
  if (textParts.some((part) => part === null)) return null
  return { key: "content", text: textParts.join("\n\n") }
}

function markdownField(value: ToolRecord): { key: string; text: string } | null {
  for (const key of ["content", "markdown", "body", "text"]) {
    const content = markdownTextValue(value[key])
    if (content) return { key, text: content.text }
  }
  return null
}

function ToolResultObjectContent({ value }: { value: ToolRecord }) {
  const markdown = markdownField(value)
  if (!markdown) {
    return (
      <pre className="max-h-[33vh] overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2.5 font-mono text-[11px] leading-5 text-strong">
        {formatToolValue(value)}
      </pre>
    )
  }

  const metadata = Object.entries(value).filter(([key]) => key !== markdown.key)
  return (
    <div className="space-y-2">
      {metadata.length > 0 && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded bg-muted/20 px-2.5 py-2 font-mono text-[10px] leading-5">
          {metadata.map(([key, fieldValue]) => (
            <React.Fragment key={key}>
              <span className="text-subtle">{key}</span>
              <code className="min-w-0 whitespace-pre-wrap break-words text-strong">
                {formatToolValue(fieldValue)}
              </code>
            </React.Fragment>
          ))}
        </div>
      )}
      <div>
        <div className="mb-1 text-[10px] text-subtle">{toolFieldLabel(markdown.key)}</div>
        <div className="max-h-[50vh] overflow-auto rounded bg-muted/20 px-2.5 py-2 text-[11px] leading-5 text-strong">
          <MarkdownRenderer content={markdown.text} />
        </div>
      </div>
    </div>
  )
}

function ToolArgumentContent({ value }: { value: unknown }) {
  if (isToolRecord(value) && typeof value.command === "string") {
    const options = Object.entries(value).filter(([key]) => key !== "command")
    return (
      <div className="space-y-2">
        <div>
          <div className="mb-1 text-[10px] text-subtle">command</div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2.5 font-mono text-[11px] leading-5 text-strong">
            {value.command}
          </pre>
        </div>
        {options.length > 0 && (
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded bg-muted/20 px-2.5 py-2 font-mono text-[10px] leading-5">
            {options.map(([key, option]) => (
              <React.Fragment key={key}>
                <span className="text-subtle">{key}</span>
                <code className="min-w-0 whitespace-pre-wrap break-words text-strong">
                  {formatToolValue(option)}
                </code>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2.5 font-mono text-[11px] leading-5 text-strong">
      {formatToolValue(value)}
    </pre>
  )
}

function ToolResultField({ label, value }: { label: string; value: unknown }) {
  const parsed = normalizeToolResult(value)
  const parsedRecord = isToolRecord(parsed) ? parsed : null
  const markdown = parsedRecord ? markdownField(parsedRecord) : null
  return (
    <div>
      <div className="mb-1 text-[10px] text-subtle">{label}</div>
      {markdown && parsedRecord ? (
        <ToolResultObjectContent value={parsedRecord} />
      ) : (
        <pre className="max-h-[33vh] overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2.5 font-mono text-[11px] leading-5 text-strong">
          {formatToolValue(parsed)}
        </pre>
      )}
    </div>
  )
}

function ToolResultContent({ value }: { value: unknown }) {
  const parsed = normalizeToolResult(value)
  if (!isToolRecord(parsed)) {
    return <ToolResultField label="Output" value={parsed} />
  }

  const envelopeKeys = new Set([
    "output",
    "stdout",
    "stderr",
    "error",
    "exit_code",
    "exitCode",
    "returncode",
    "return_code",
  ])
  const isEnvelope = Object.keys(parsed).some((key) => envelopeKeys.has(key))
  if (!isEnvelope) return <ToolResultField label="Output" value={parsed} />

  const output = parsed.output ?? parsed.stdout
  const stderr = parsed.stderr
  const error = parsed.error
  const exitCode = parsed.exit_code ?? parsed.exitCode ?? parsed.returncode ?? parsed.return_code
  const extraEntries = Object.entries(parsed).filter(
    ([key, fieldValue]) =>
      !envelopeKeys.has(key) && hasToolValue(fieldValue),
  )

  return (
    <div className="space-y-2">
      {hasToolValue(output) && <ToolResultField label="Output" value={output} />}
      {hasToolValue(stderr) && <ToolResultField label="Stderr" value={stderr} />}
      {hasToolValue(error) && <ToolResultField label="Error" value={error} />}
      {hasToolValue(exitCode) && (
        <div className="flex items-center gap-2 rounded bg-muted/20 px-2.5 py-1.5 font-mono text-[10px]">
          <span className="text-subtle">Exit code</span>
          <code className="text-strong">{formatToolValue(exitCode)}</code>
        </div>
      )}
      {extraEntries.map(([key, fieldValue]) => (
        <ToolResultField key={key} label={toolFieldLabel(key)} value={fieldValue} />
      ))}
    </div>
  )
}

function ToolCallBubble({ interaction }: { interaction?: ChatInteraction }) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState<"args" | "result" | null>(null)

  // Defensive: a malformed block must never crash the reasoning panel.
  if (!interaction) return null

  const copyToolValue = async (value: string, field: "args" | "result") => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
      } else {
        const textarea = document.createElement("textarea")
        textarea.value = value
        textarea.setAttribute("readonly", "true")
        textarea.style.position = "fixed"
        textarea.style.opacity = "0"
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand("copy")
        textarea.remove()
      }
      setCopied(field)
      window.setTimeout(() => setCopied(null), 1600)
    } catch {
      // Clipboard access is optional; the output remains readable without it.
    }
  }

  const rawContent = interaction.content || ""
  const toolName =
    interaction.tool ||
    interaction.title?.replace(/^Tool:\s*/i, "") ||
    interaction.kind ||
    "tool"
  const rawArgs = interaction.args !== undefined ? interaction.args : rawContent || undefined
  const argsValue = parseEmbeddedJson(rawArgs)
  const argsPreviewValue =
    isToolRecord(argsValue) && typeof argsValue.command === "string"
      ? argsValue.command
      : argsValue
  const argsPreview = argsPreviewValue === undefined ? "" : compactToolValue(argsPreviewValue)
  const argsCopyText = argsValue === undefined ? "" : formatToolValue(argsValue)
  const hasResult = interaction.result !== undefined && interaction.result !== null
  const resultValue = hasResult ? normalizeToolResult(interaction.result) : undefined
  const resultCopyText = hasResult ? formatToolValue(resultValue) : ""
  const status = interaction.status || (hasResult ? "completed" : "")
  const StatusIcon =
    status === "running"
      ? Loader2
      : status === "error"
        ? CircleAlert
        : status === "completed"
          ? Check
          : null
  const hasDetails = Boolean(argsValue !== undefined || hasResult || status === "running")

  return (
    <div className="my-2 rounded-lg border border-border/40 bg-muted/10 px-2.5 py-1.5">
      <button
        type="button"
        onClick={() => hasDetails && setExpanded((value) => !value)}
        className={cn(
          "flex w-full items-center gap-2 text-left text-xs",
          hasDetails ? "cursor-pointer hover:opacity-80" : "cursor-default",
        )}
        aria-expanded={hasDetails ? expanded : undefined}
      >
        <span className="shrink-0 text-subtle">Tool:</span>
        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-text">
          {toolName}
        </span>
        {argsPreview && (
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-subtle">
            {argsPreview}
          </span>
        )}
        {StatusIcon && (
          <StatusIcon
            className={cn(
              "size-3 shrink-0",
              status === "running" && "animate-spin text-accent-text",
              status === "error" && "text-destructive",
              status === "completed" && "text-accent-text",
            )}
            aria-label={status}
          />
        )}
        {hasDetails && (
          <ChevronDown
            className={cn(
              "size-3 shrink-0 text-subtle transition-transform",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        )}
      </button>
      {expanded && hasDetails && (
        <div className="mt-2 space-y-3 border-t border-border/40 pt-2">
          {argsValue !== undefined && (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-strong">
                <span>Arguments</span>
                {argsCopyText && (
                  <button
                    type="button"
                    onClick={() => void copyToolValue(argsCopyText, "args")}
                    className="rounded p-1 text-subtle transition-colors hover:bg-muted hover:text-strong"
                    title="Copy arguments"
                    aria-label="Copy arguments"
                  >
                    {copied === "args" ? <Check className="size-3" /> : <Copy className="size-3" />}
                  </button>
                )}
              </div>
              <ToolArgumentContent value={argsValue} />
            </div>
          )}
          {(hasResult || status === "running" || status === "error") && (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-strong">
                <span>Result</span>
                {resultCopyText && (
                  <button
                    type="button"
                    onClick={() => void copyToolValue(resultCopyText, "result")}
                    className="rounded p-1 text-subtle transition-colors hover:bg-muted hover:text-strong"
                    title="Copy result"
                    aria-label="Copy result"
                  >
                    {copied === "result" ? <Check className="size-3" /> : <Copy className="size-3" />}
                  </button>
                )}
              </div>
              {hasResult ? (
                <ToolResultContent value={resultValue} />
              ) : (
                <div className="rounded bg-muted/30 p-2.5 font-mono text-[11px] leading-5 text-subtle">
                  {status === "running" ? "Running…" : "No result returned"}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ReasoningTextBlock — memoized rendering of a reasoning text chunk.
//
// Once a tool_call block is pushed, the preceding text block is immutable.
// React.memo ensures it is never re-rendered after the first render.
//
// During streaming, the lightweight ReasoningMarkdown is used (remarkGfm only,
// no math/syntax highlighting) because the active chunk re-renders on every
// SSE delta. When not streaming (frozen chunks or final state), the full
// MarkdownRenderer is used for complete formatting.
// ---------------------------------------------------------------------------

const ReasoningTextBlock = React.memo(function ReasoningTextBlock({
  content,
  streaming = false,
}: {
  content: string
  streaming?: boolean
}) {
  const normalized = separateAdjacentBold(content)
  return (
    <div className="reasoning-markdown">
      {streaming ? (
        <ReasoningMarkdown content={normalized} />
      ) : (
        <MarkdownRenderer content={normalized} />
      )}
    </div>
  )
})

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

/**
 * Codex emits short progress headings adjacent with no whitespace between
 * them (e.g. **A****B****C**), which renders as glued-together bold runs.
 * Insert a pipe separator so each heading stays visually distinct.
 */
function separateAdjacentBold(text: string): string {
  return text.replace(/\*\*([^*\r\n]+)\*\*(?=\*\*)/g, "**$1** | ")
}

/** Render **bold** and *italic* markdown as HTML (no other markdown). */
function renderInlineMarkdown(text: string): string {
  return separateAdjacentBold(text)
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

/**
 * Format the elapsed time between the user's message and the final response
 * for the completed-thinking label.
 *
 * - Under 5 seconds: generic "a few seconds" (the raw millisecond threshold is
 *   used so a 4.6s response doesn't round up to "5 seconds").
 * - Under a minute: seconds only — "Thought for 45 seconds".
 * - A minute or more: "Thought for X minutes Y seconds" (zero seconds omitted).
 */
function formatThoughtDuration(elapsedMs?: number): string | null {
  if (elapsedMs === undefined || !Number.isFinite(elapsedMs) || elapsedMs < 0) return null
  if (elapsedMs < 5000) return "Thought for a few seconds"
  const totalSeconds = Math.round(elapsedMs / 1000)
  if (totalSeconds < 60) return `Thought for ${totalSeconds} seconds`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const minutesLabel = minutes === 1 ? "1 minute" : `${minutes} minutes`
  if (seconds === 0) return `Thought for ${minutesLabel}`
  return `Thought for ${minutesLabel} ${seconds} second${seconds === 1 ? "" : "s"}`
}

/**
 * Live timer format for the streaming disclosure: "45s" under a minute,
 * "2m 37s" from a minute up.
 */
function formatLiveDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds}s`
}

function normalizeLabelText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/**
 * Extract the latest Codex action heading from reasoning text.
 *
 * Codex emits its short progress updates as standalone bold headings, sometimes
 * adjacent with no whitespace: **A****B****C**. The repeated capture group
 * deliberately retains the final complete heading in each adjacent sequence.
 */
function extractLatestCodexHeading(text: string): string | null {
  const headingPattern = /(?:^|\n)\s*(?:\*\*([^*\r\n]+)\*\*)+(?=\s*(?:\n|$))/g
  let latest = ""

  for (const match of text.matchAll(headingPattern)) {
    const heading = normalizeLabelText(match[1] || "")
    if (heading) latest = heading
  }

  return latest || null
}

function initialThinkingLabel(candidate: ThinkingLabelCandidate, streaming: boolean): string {
  if (!streaming) return candidate.text
  if (!candidate.immediate && candidate.text.length < THINKING_LABEL_MIN_CHARS) {
    return "Thinking..."
  }
  return candidate.text
}

function textFromBlocks(blocks?: any[], separator = ""): string {
  if (!Array.isArray(blocks)) return ""
  return blocks
    .filter((block) => block?.type === "text" && typeof block.content === "string" && block.content)
    .map((block) => block.content as string)
    .join(separator)
}

function isWaitingThinking(text: string): boolean {
  return text.trim() === "Waiting for Hermes to start responding..."
}

/**
 * Combine the frozen block history with the active streaming tail.
 *
 * ChatPage deliberately publishes blocks only at tool boundaries, while
 * `thinking` contains the current text block. The active session renderer can
 * publish a full block timeline, so avoid appending the same full thinking
 * trace twice.
 */
function composeThinkingText(thinking: string, blocks: any[] | undefined, streaming: boolean): string {
  const blockText = textFromBlocks(blocks)
  const labelledBlockText = textFromBlocks(blocks, "\n\n")
  if (!streaming) return labelledBlockText || thinking || ""

  const activeThinking = thinking || ""
  if (!activeThinking.trim() || isWaitingThinking(activeThinking)) {
    return labelledBlockText || activeThinking
  }

  const blockContainsFullThinking =
    blockText.length > 0 &&
    (blockText === activeThinking || normalizeLabelText(blockText) === normalizeLabelText(activeThinking))

  if (blockContainsFullThinking || !blockText) return labelledBlockText || activeThinking
  return `${labelledBlockText}\n\n${activeThinking}`
}

function hasActiveThinkingTail(thinking: string, blocks: any[] | undefined, streaming: boolean): boolean {
  if (!streaming || !thinking.trim() || isWaitingThinking(thinking)) return false

  const blockText = textFromBlocks(blocks)
  if (!blockText) return true

  return !(
    blockText === thinking ||
    normalizeLabelText(blockText) === normalizeLabelText(thinking)
  )
}

/**
 * Build a live preview label for the reasoning disclosure.
 *
 * The label follows the combined frozen reasoning history and active streaming
 * tail. Tool calls are shown separately by `deriveToolActivity` while they are
 * pending, so they do not need to be inserted into the reasoning preview.
 */
function extractThinkingLabel(thinking: string, blocks?: any[], streaming = true, elapsedMs?: number): ThinkingLabelCandidate {
  // Completed responses show how long the agent thought instead of the
  // generic "Show thinking" (or the final Codex action heading).
  if (!streaming) {
    const durationLabel = formatThoughtDuration(elapsedMs)
    if (durationLabel) return { text: durationLabel, immediate: true }
    return { text: THINKING_DONE_LABEL, immediate: true }
  }

  const combined = composeThinkingText(thinking, blocks, streaming)

  // Codex emits concise action names as standalone **bold** headings. They are
  // semantically useful even when below the normal prose-preview threshold.
  const codexHeading = extractLatestCodexHeading(combined)
  if (codexHeading) {
    return { text: truncateHead(codexHeading, 75), immediate: true }
  }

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

  // Latest paragraph is still partial. Keep showing the most recent paragraph
  // that already has enough substance until the active paragraph is useful.
  for (let i = paragraphs.length - 2; i >= 0; i--) {
    if (paragraphs[i].length >= THINKING_LABEL_MIN_CHARS) {
      return { text: truncateHead(paragraphs[i], 75), immediate: false }
    }
  }

  return { text: truncateHead(latest, 75), immediate: false }
}

interface ToolActivityDescription {
  kind: string
  icon: React.ElementType
  label: string
  aggregateLabel: string
  noun: string
  target?: string
}

interface ToolActivity {
  icon: React.ElementType
  label: string
  /** Stable while an aggregate group remains the same, so count updates do not flicker. */
  key: string
}

function parseToolArguments(content: string | undefined): Record<string, any> {
  const raw = (content || "").trim()
  if (!raw) return {}

  const candidates = [raw]
  const objectStart = raw.indexOf("{")
  if (objectStart > 0) candidates.push(raw.slice(objectStart))

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, any>
      }
    } catch {
      // Older persisted interactions may contain a human-readable preview.
    }
  }
  return {}
}

function toolNameFromInteraction(interaction: ChatInteraction): string {
  const title = (interaction.title || "").replace(/^Tool:\s*/i, "").trim()
  return (title || interaction.kind || "tool").split(".").pop() || "tool"
}

function stringToolArgument(args: Record<string, any>, ...keys: string[]): string {
  for (const key of keys) {
    if (typeof args[key] === "string" && args[key].trim()) return args[key].trim()
  }
  return ""
}

function compactActivityText(value: string, maxLen = 56): string {
  const text = normalizeLabelText(value)
  return text.length > maxLen ? truncateHead(text, maxLen) : text
}

function toolFilename(value: string): string {
  const withoutQuery = value.split(/[?#]/, 1)[0]
  const parts = withoutQuery.replace(/\\/g, "/").split("/").filter(Boolean)
  return parts[parts.length - 1] || "file"
}

function navigationTarget(value: string): string {
  try {
    const url = new URL(value)
    // Do not expose query strings or fragments, which may contain tokens.
    return compactActivityText(`${url.host}${url.pathname === "/" ? "" : url.pathname}`)
  } catch {
    return compactActivityText(value.replace(/^https?:\/\//i, ""))
  }
}

function humanizeToolName(name: string): string {
  return name
    .replace(/^mcp_/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function describeToolCall(interaction: ChatInteraction): ToolActivityDescription {
  const tool = toolNameFromInteraction(interaction)
  const lower = tool.toLowerCase()
  const args = parseToolArguments(interaction.content)
  const path = stringToolArgument(args, "path", "file_path", "filename")

  if (/^(read_file|get_file|read|cat|open_file)$/.test(lower)) {
    const filename = path ? toolFilename(path) : "file"
    return {
      kind: "read",
      icon: FileText,
      label: `Reading ${filename}`,
      aggregateLabel: "Reading files",
      noun: "files",
    }
  }

  if (/^(delete_file|remove_file|unlink)$/.test(lower)) {
    const filename = path ? toolFilename(path) : "file"
    return {
      kind: "delete",
      icon: File,
      label: `Deleting ${filename}`,
      aggregateLabel: "Deleting files",
      noun: "files",
    }
  }

  if (/^(write_file|create_file)$/.test(lower)) {
    const filename = path ? toolFilename(path) : "file"
    return {
      kind: "write",
      icon: Pencil,
      label: `Writing ${filename}`,
      aggregateLabel: "Writing files",
      noun: "files",
    }
  }

  if (/^(patch|apply_patch|edit_file|update_file)$/.test(lower)) {
    const filename = path ? toolFilename(path) : "file"
    return {
      kind: "update",
      icon: Pencil,
      label: `Updating ${filename}`,
      aggregateLabel: "Updating files",
      noun: "files",
    }
  }

  if (
    lower === "search_files" ||
    lower === "find" ||
    lower === "search"
  ) {
    const pattern = stringToolArgument(args, "pattern", "query", "q")
    const target = pattern ? compactActivityText(pattern) : undefined
    return {
      kind: "file-search",
      icon: Search,
      label: target ? `Searching files “${target}”` : "Searching files",
      aggregateLabel: "Searching files",
      noun: "searches",
      target,
    }
  }

  if (
    lower.includes("image_search") ||
    lower === "vision_analyze" ||
    lower === "browser_vision" ||
    lower === "browser_get_images"
  ) {
    const image = stringToolArgument(args, "path", "image_url", "url")
    const target = image ? toolFilename(image) : undefined
    return {
      kind: "vision",
      icon: ImageIcon,
      label: target ? `Analysing ${target}` : "Analysing an image",
      aggregateLabel: "Analysing images",
      noun: "images",
      target,
    }
  }

  if (
    lower.includes("web_search") ||
    lower.includes("news_search") ||
    lower.includes("video_search") ||
    lower.includes("local_search") ||
    lower.includes("llm_context") ||
    lower.includes("brave_search")
  ) {
    const query = stringToolArgument(args, "query", "q", "search")
    const target = query ? compactActivityText(query) : undefined
    return {
      kind: "web-search",
      icon: Search,
      label: target ? `Searching “${target}”` : "Searching the web",
      aggregateLabel: "Searching the web",
      noun: "searches",
      target,
    }
  }

  if (lower === "browser_navigate" || lower === "web_extract") {
    const url = stringToolArgument(args, "url", "href")
    const target = url ? navigationTarget(url) : undefined
    return {
      kind: "navigate",
      icon: Globe,
      label: target ? `Navigating to ${target}` : "Browsing the web",
      aggregateLabel: "Navigating",
      noun: "pages",
      target,
    }
  }

  if (lower.startsWith("browser_")) {
    return {
      kind: "browser",
      icon: MousePointerClick,
      label: "Using the browser",
      aggregateLabel: "Using the browser",
      noun: "actions",
    }
  }

  if (
    lower === "terminal" ||
    lower === "execute_code" ||
    lower === "process" ||
    lower === "browser_console"
  ) {
    return {
      kind: "terminal",
      icon: Terminal,
      label: "Running command",
      aggregateLabel: "Running commands",
      noun: "commands",
    }
  }

  return {
    kind: "other",
    icon: Wrench,
    label: `Using ${humanizeToolName(tool)}`,
    aggregateLabel: "Using tools",
    noun: "tools",
  }
}

/**
 * Tool results do not currently have a separate block in the webchat stream.
 * A trailing contiguous run of tool_call blocks therefore represents the
 * pending tool group until a real active reasoning tail appears.
 */
function getTrailingToolCalls(
  blocks: any[] | undefined,
  hasActiveThinking: boolean,
  streaming: boolean,
): ChatInteraction[] {
  if (!streaming || hasActiveThinking || !Array.isArray(blocks) || blocks.length === 0) {
    return []
  }

  const pending: ChatInteraction[] = []
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block?.type !== "tool_call" || !block.interaction) break
    pending.unshift(block.interaction as ChatInteraction)
  }

  // Keep one entry per call id if an older stream duplicated an interaction.
  const seen = new Set<string>()
  return pending.filter((interaction) => {
    const id = interaction.id || `${interaction.title}:${interaction.content}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function deriveToolActivity(
  blocks: any[] | undefined,
  hasActiveThinking: boolean,
  streaming: boolean,
): ToolActivity | null {
  const activeCalls = getTrailingToolCalls(blocks, hasActiveThinking, streaming)
  if (activeCalls.length === 0) return null

  const descriptions = activeCalls.map(describeToolCall)
  if (descriptions.length === 1) {
    const description = descriptions[0]
    return {
      icon: description.icon,
      label: description.label,
      key: `single:${description.kind}:${activeCalls[0].id}`,
    }
  }

  const kinds = [...new Set(descriptions.map((description) => description.kind))]
  if (kinds.length === 1) {
    const first = descriptions[0]
    const targets = descriptions.map((description) => description.target).filter(Boolean)
    const sameTarget = targets.length === descriptions.length && targets.every((target) => target === targets[0])
    const targetSuffix = sameTarget ? ` “${targets[0]}”` : ""
    return {
      icon: first.icon,
      label: `${first.aggregateLabel}${targetSuffix} · ${descriptions.length} ${first.noun}`,
      key: `group:${first.kind}`,
    }
  }

  return {
    icon: Layers,
    label: `Using ${descriptions.length} tools`,
    key: `multiple:${kinds.sort().join(",")}`,
  }
}

const ThinkingBody = React.memo(function ThinkingBody({
  thinking,
  streaming,
  interactions,
  blocks,
  truncated,
  open,
}: {
  thinking: string
  streaming: boolean
  interactions?: ChatInteraction[]
  blocks?: any[]
  truncated?: boolean
  open: boolean
}) {
  const toolCalls = interactions?.filter((interaction) => interaction.kind === "tool_call") || []
  const [isPending, startTransition] = useTransition()

  // Keep rendered content alive during the close animation (300ms) so the grid
  // has something to collapse. When closed (and the close-animation timer has
  // elapsed), content is cleared, removing the Markdown render cost entirely.
  // During streaming, content only renders when the user has the disclosure
  // open — the closed streaming state shows just the header label.
  //
  // Opening: use startTransition so the heavy Markdown render is deferred to
  // a lower priority. The CSS grid animation starts immediately (it's just
  // a CSS transition on grid-template-rows), and the content renders
  // concurrently without blocking the main thread. A spinner shows while
  // the transition is pending.
  const [renderContent, setRenderContent] = useState(open)
  useEffect(() => {
    if (open) {
      startTransition(() => setRenderContent(true))
      return
    }
    // Closing: keep content alive for the 300ms grid animation, then clear.
    const timer = setTimeout(() => setRenderContent(false), 300)
    return () => clearTimeout(timer)
  }, [open])

  const segments = useMemo(() => {
    if (!renderContent) return []
    if (streaming) {
      // During streaming, blocks contains frozen text chunks (immutable after
      // a tool call boundary) and tool_call entries. The `thinking` prop holds
      // only the last (active) text block. Frozen chunks are rendered via
      // ReasoningTextBlock (React.memo) so they are never re-rendered.
      const result: any[] = []
      if (blocks && blocks.length > 0) {
        for (const block of blocks) {
          result.push(block)
        }
      }
      if (thinking.trim()) {
        result.push({ type: "text", content: thinking })
      }
      return result
    }
    if (blocks && blocks.length > 0) return blocks
    return parseThinkingSegments(thinking, toolCalls)
  }, [blocks, streaming, thinking, toolCalls, renderContent])

  // --- Scroll management ---
  // The goal: keep the view pinned to the bottom when the user is at the
  // bottom, and keep the view exactly where the user scrolled to when they're
  // not. Two challenges:
  //   1. useEffect runs after paint, so the scroll position is visibly wrong
  //      for one frame. Using useLayoutEffect fixes this — it runs before
  //      paint, so the user never sees the jump.
  //   2. When new content is added (a tool call bubble animates in, or a new
  //      text chunk is pushed), the content height grows. The browser doesn't
  //      auto-scroll, so the view drifts up from the bottom. A ResizeObserver
  //      watches the content height and re-pins to the bottom if the user was
  //      at the bottom.
  //
  // The `isUserScrolledUpRef` is set to false whenever we programmatically
  // scroll to the bottom, so the subsequent scroll event (fired by our own
  // scrollTop assignment) doesn't mark the user as "scrolled up".

  const scrollRef = useRef<HTMLDivElement>(null)
  const isUserScrolledUpRef = useRef(false)
  const isProgrammaticScrollRef = useRef(false)
  const prevContentHeightRef = useRef(0)

  // Determine if the view is at the bottom (within a small tolerance).
  const isAtBottom = useCallback((el: HTMLDivElement) => {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 12
  }, [])

  // Scroll event handler: only update the "user scrolled up" flag for
  // user-initiated scrolls, not for programmatic ones.
  const onScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) {
      isProgrammaticScrollRef.current = false
      return
    }
    const el = scrollRef.current
    if (!el) return
    isUserScrolledUpRef.current = !isAtBottom(el)
  }, [isAtBottom])

  // Scroll to the bottom synchronously (before paint) when content changes
  // while streaming and the user hasn't scrolled up.
  useLayoutEffect(() => {
    if (!streaming || !renderContent) return
    const el = scrollRef.current
    if (!el || isUserScrolledUpRef.current) return
    isProgrammaticScrollRef.current = true
    el.scrollTop = el.scrollHeight
  }, [thinking, streaming, renderContent, blocks])

  // ResizeObserver: when content height grows (new chunk, tool call bubble),
  // re-pin to the bottom if the user was at the bottom.
  useEffect(() => {
    if (!streaming || !renderContent) return
    const el = scrollRef.current
    if (!el) return

    const ro = new ResizeObserver(() => {
      if (isUserScrolledUpRef.current) return
      const newHeight = el.scrollHeight
      if (newHeight > prevContentHeightRef.current) {
        isProgrammaticScrollRef.current = true
        el.scrollTop = el.scrollHeight
      }
      prevContentHeightRef.current = newHeight
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [streaming, renderContent])

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className={cn(
        "max-h-[33vh] overscroll-contain border-t border-border/50 px-3 py-3 text-xs leading-5 text-muted-foreground",
        "overflow-y-auto",
        streaming && "reasoning-live-window",
        streaming && truncated && "reasoning-live-window-truncated",
      )}
    >
      {isPending && (
        <div className="flex items-center justify-center py-6 text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
        </div>
      )}
      {!isPending && renderContent && (() => {
        // During streaming, the active (last) text segment is the one that
        // re-renders on every SSE delta. All other text segments are frozen.
        // Find the index of the last text segment to determine which one is
        // active.
        let lastTextIdx = -1
        for (let i = segments.length - 1; i >= 0; i--) {
          if (segments[i].type === "text") {
            lastTextIdx = i
            break
          }
        }
        return segments.map((segment, index) => {
          if (segment.type === "text") {
            const isActive = streaming && index === lastTextIdx
            return (
              <ReasoningTextBlock
                key={`text-${index}`}
                content={segment.content}
                streaming={isActive}
              />
            )
          }
          // Only render tool_call blocks that carry a real interaction.
          // Other block types (e.g. "todos", rendered by TodoDisclosure at
          // message level) are skipped — never fall through to ToolCallBubble
          // with an undefined interaction (crashes on interaction.content).
          if (segment.type === "tool_call" && segment.interaction) {
            return (
              <div key={`tc-${index}`} className="mx-0">
                <ToolCallBubble interaction={segment.interaction} />
              </div>
            )
          }
          return null
        })
      })()}
    </div>
 )
})

const ThinkingDisclosure = React.memo(function ThinkingDisclosure({
  thinking,
  streaming,
  interactions,
  blocks,
  truncated = false,
  elapsedMs,
  startTimeMs,
  hasThinking = false,
  hasInteractions = false,
  hasBlocks = false,
  thinkingLoading = false,
  onOpenThinking,
}: {
  thinking: string
  streaming: boolean
  interactions?: ChatInteraction[]
  blocks?: any[]
  truncated?: boolean
  /** Elapsed ms from the preceding user message to this final response. */
  elapsedMs?: number
  /** Epoch ms of the turn's start — the persisted user-message timestamp. */
  startTimeMs?: number
  /** Thinking exists server-side but is not loaded yet (lazy /extras). */
  hasThinking?: boolean
  /** Rich activity exists server-side but is not loaded yet. */
  hasInteractions?: boolean
  hasBlocks?: boolean
  thinkingLoading?: boolean
  /** Called when the user first opens the disclosure. */
  onOpenThinking?: () => void
}) {
  const [open, setOpen] = useState(false)
  // Live ticking clock for the streaming timer. Anchored to the persisted
  // start time rather than a browser-local "stream began" instant, so the
  // elapsed is correct even if this tab opened mid-stream or was refreshed.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!streaming || startTimeMs === undefined) return
    setNowMs(Date.now())
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [streaming, startTimeMs])
  const labelCandidate = useMemo(
    () => extractThinkingLabel(thinking, blocks, streaming, elapsedMs),
    [thinking, blocks, streaming, elapsedMs],
  )
  const [displayedLabel, setDisplayedLabel] = useState(() =>
    initialThinkingLabel(labelCandidate, streaming),
  )
  const displayedLabelRef = useRef(initialThinkingLabel(labelCandidate, streaming))
  const pendingLabelRef = useRef(labelCandidate)
  const labelTimerRef = useRef<number | null>(null)
  const lastLabelUpdateRef = useRef(0)
  const hasLiveThinking = hasActiveThinkingTail(thinking, blocks, streaming)
  const toolActivity = useMemo(
    () => deriveToolActivity(blocks, hasLiveThinking, streaming),
    [blocks, hasLiveThinking, streaming],
  )
  const ActivityIcon = toolActivity?.icon || Sparkles
  const activityKey = toolActivity?.key || `reasoning:${displayedLabel}`

  useEffect(() => {
    displayedLabelRef.current = displayedLabel
  }, [displayedLabel])

  useEffect(() => {
    return () => {
      if (labelTimerRef.current !== null) window.clearTimeout(labelTimerRef.current)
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

  const hasContent = Boolean(
    thinking.trim() ||
    hasThinking ||
    hasInteractions ||
    hasBlocks ||
    interactions?.some((interaction) => interaction.kind === "tool_call") ||
    blocks?.some((block) => block?.type === "text" && block?.content?.trim()),
  )

  // No content at all — hide the component. The expensive body is mounted
  // only once the user opens the disclosure.
  if (!hasContent) {
    return null
  }

  return (
    <div className="glass glass-edge mb-3 rounded-xl">
      <button
        type="button"
        onClick={() => {
          setOpen((value) => {
            if (!value) onOpenThinking?.()
            return !value
          })
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground"
        aria-expanded={open}
      >
        <span
          className="relative min-w-0 flex-1 overflow-hidden"
          aria-live="polite"
          aria-atomic="true"
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={activityKey}
              className="flex min-w-0 items-center gap-2"
              initial={{ opacity: 0, y: 5, filter: "blur(3px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -5, filter: "blur(3px)" }}
              transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
            >
              <ActivityIcon
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 transition-colors duration-300",
                  streaming && "text-accent-text",
                )}
              />
              {toolActivity ? (
                <span className={cn("min-w-0 truncate", streaming && "thinking-gradient")}>
                  {toolActivity.label}
                </span>
              ) : (
                <span
                  className={cn("min-w-0 truncate", streaming && "thinking-gradient")}
                  dangerouslySetInnerHTML={{
                    __html: renderInlineMarkdown(displayedLabel),
                  }}
                />
              )}
            </motion.span>
          </AnimatePresence>
        </span>
        {streaming && startTimeMs !== undefined && (
          <span
            className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground/70"
            title="Time spent thinking"
          >
            {formatLiveDuration(nowMs - startTimeMs)}
          </span>
        )}
        {thinkingLoading && !thinking && (
          <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground/70" />
        )}
        <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-250", open ? "rotate-180" : "-rotate-90")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")} >
        <div className="min-h-0 overflow-hidden">
          <ThinkingBody
            thinking={thinking}
            streaming={streaming}
            interactions={interactions}
            blocks={blocks}
            truncated={truncated}
            open={open}
          />
        </div>
      </div>
    </div>
  )
})

// ---------------------------------------------------------------------------
// TodoDisclosure — collapsible todo list tied to the assistant message
// ---------------------------------------------------------------------------
// The todo tool writes the FULL list on every call, so each snapshot is
// complete. During streaming the label follows the current todo (first
// pending/in_progress item); when the displayed item flips to completed or
// cancelled it is held briefly with its terminal icon, then the label
// transitions to the next todo (same animation as the reasoning label).
// Once the message has completed, the label shows a summary and the frozen
// snapshot never changes again.

const TODO_HOLD_MS = 1200

const TODO_STATUS_ICONS = {
  pending: Square,
  in_progress: SquarePen,
  completed: SquareCheckBig,
  cancelled: SquareOff,
} as const

/** Live messages carry `message.todos`; DB-loaded messages derive the frozen
 *  snapshot from the "todos" block the adapter persists on the message.
 *  Blocks accumulate one snapshot per todo update, so the LAST todos block
 *  is the final state — never the first (that would show a stale early
 *  snapshot after refresh). */
function extractTodos(message: ChatMessage, blocks: any[]): TodoItem[] {
  if (Array.isArray(message.todos) && message.todos.length > 0) return message.todos
  const todosBlocks = (blocks || []).filter((b) => b && b.type === "todos")
  const block = todosBlocks[todosBlocks.length - 1]
  return Array.isArray(block?.todos) ? block.todos : []
}

const TodoDisclosure = React.memo(function TodoDisclosure({
  todos,
  streaming,
}: {
  todos: TodoItem[]
  streaming: boolean
}) {
  const [open, setOpen] = useState(false)
  const [labelTodo, setLabelTodo] = useState<TodoItem | null>(null)
  const [appReduceMotion, setAppReduceMotion] = useState(false)
  const holdTimerRef = useRef<number | null>(null)
  const systemReduceMotion = useReducedMotion()
  const reduceMotion = Boolean(systemReduceMotion || appReduceMotion)

  useEffect(() => {
    const root = document.documentElement
    const update = () => setAppReduceMotion(root.classList.contains("reduce-motion"))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  const currentTodo = useMemo(
    () => todos.find((t) => t.status === "pending" || t.status === "in_progress") || null,
    [todos],
  )
  const allDone = useMemo(
    () =>
      todos.length > 0 &&
      todos.every((t) => t.status === "completed" || t.status === "cancelled"),
    [todos],
  )

  useEffect(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
    // Completed message (or stream with everything finished): summary label.
    if (!streaming || !currentTodo) {
      setLabelTodo(null)
      return
    }
    if (labelTodo && labelTodo.id !== currentTodo.id) {
      // Displayed item changed. If the previous one just became terminal,
      // hold it with its terminal icon so the finished state is visible,
      // then transition to the new current todo.
      const prev = todos.find((t) => t.id === labelTodo.id)
      if (prev && (prev.status === "completed" || prev.status === "cancelled")) {
        holdTimerRef.current = window.setTimeout(() => {
          holdTimerRef.current = null
          setLabelTodo(currentTodo)
        }, TODO_HOLD_MS)
        return
      }
    }
    setLabelTodo(currentTodo)
  }, [todos, streaming, currentTodo, labelTodo])

  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
    },
    [],
  )

  if (todos.length === 0) return null

  const summaryMode: "allDone" | "partial" | null = !streaming
    ? allDone
      ? "allDone"
      : "partial"
    : !currentTodo
      ? "allDone"
      : null
  const showSummary = summaryMode !== null
  const LabelIcon = showSummary
    ? summaryMode === "allDone"
      ? ListChecks
      : ListTodo
    : labelTodo
      ? TODO_STATUS_ICONS[labelTodo.status]
      : SquarePen
  const labelText = showSummary
    ? summaryMode === "allDone"
      ? "All to-dos done"
      : "To-dos partially completed"
    : labelTodo?.content ?? ""
  const labelKey = showSummary ? summaryMode : labelTodo?.id ?? "todo"

  return (
    <div className="glass glass-edge mb-3 rounded-xl">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground"
        aria-expanded={open}
      >
        <span
          className="relative min-w-0 flex-1 overflow-hidden"
          aria-live="polite"
          aria-atomic="true"
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={labelKey}
              className="flex min-w-0 items-center gap-2"
              initial={{ opacity: 0, y: 5, filter: "blur(3px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -5, filter: "blur(3px)" }}
              transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
            >
              <LabelIcon
                aria-hidden="true"
                className={cn("size-4 shrink-0", streaming && "text-accent-text")}
              />
              <span className={cn("min-w-0 truncate", streaming && "thinking-gradient")}>
                {labelText}
              </span>
            </motion.span>
          </AnimatePresence>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-250", open ? "rotate-180" : "-rotate-90")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="min-h-0 overflow-hidden">
          <div className="border-t border-border/60 px-3 py-2">
            <ul className="space-y-1.5">
              {todos.map((t) => {
                const ItemIcon = TODO_STATUS_ICONS[t.status] ?? Square
                const terminal = t.status === "completed" || t.status === "cancelled"
                const active = t.status === "in_progress"
                return (
                  <motion.li
                    key={t.id}
                    layout="position"
                    initial={reduceMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.4, 0, 0.2, 1] }}
                    className={cn(
                      "flex items-start gap-2 rounded-lg text-sm transition-colors duration-300",
                      active && "bg-primary/[0.06] px-1.5 py-1 -mx-1.5",
                      terminal ? "text-muted-foreground/60" : "text-foreground",
                    )}
                  >
                    <span className="relative mt-0.5 flex size-4 shrink-0 items-center justify-center">
                      {active && !reduceMotion && (
                        <motion.span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-md bg-primary/20"
                          initial={{ opacity: 0, scale: 0.7 }}
                          animate={{ opacity: [0.35, 0, 0.35], scale: [0.8, 1.35, 0.8] }}
                          transition={{ duration: 2, ease: "easeInOut", repeat: Infinity }}
                        />
                      )}
                      <AnimatePresence initial={false} mode="wait">
                        <motion.span
                          key={t.status}
                          className="relative flex size-4 items-center justify-center"
                          initial={reduceMotion ? false : { opacity: 0, scale: 0.65, rotate: -15 }}
                          animate={{ opacity: 1, scale: 1, rotate: 0 }}
                          exit={reduceMotion ? undefined : { opacity: 0, scale: 0.65, rotate: 15 }}
                          transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.4, 0, 0.2, 1] }}
                        >
                          <ItemIcon
                            aria-hidden="true"
                            className={cn("size-4", active && "text-accent-text")}
                          />
                        </motion.span>
                      </AnimatePresence>
                    </span>
                    <span className={cn("min-w-0", t.status === "cancelled" && "line-through")}>
                      {t.content}
                    </span>
                  </motion.li>
                )
              })}
            </ul>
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
  onPreviewFile,
  onSuggestionClick,
  streaming,
  sources,
}: {
  segments: MediaSegment[]
  onArtifactSidebar?: (code: string, language: string, title?: string) => void
  onPreviewFile?: (file: PreviewFile) => void
  onSuggestionClick?: (text: string) => void
  streaming?: boolean
  sources?: Source[]
}) {
  const rendered: React.ReactNode[] = []
  let index = 0

  while (index < segments.length) {
    const segment = segments[index]
    if (segment.type === "text") {
      rendered.push(
        <MarkdownRenderer
          key={`text-${index}`}
          content={segment.content}
          streaming={streaming}
          onArtifactSidebar={onArtifactSidebar}
          onSuggestionClick={onSuggestionClick}
          sources={sources}
        />,
      )
      index += 1
      continue
    }

    const path = segment.path || ""
    if (isImagePath(path)) {
      const items: ImageItem[] = []
      const start = index
      // MEDIA markers with no prose between them form one carousel. A normal
      // text segment deliberately breaks the run, so separately described
      // images remain separate attachments.
      while (index < segments.length && segments[index].type === "media") {
        const imagePath = segments[index].path || ""
        if (!isImagePath(imagePath)) break
        const filename = filenameFromPath(imagePath)
        items.push({
          src: resolveMediaPath(imagePath),
          alt: filename,
          title: filename,
        })
        index += 1
      }
      rendered.push(<ImageCarousel key={`media-carousel-${start}`} items={items} />)
      continue
    }

    const resolvedUrl = resolveMediaPath(path)
    const filename = filenameFromPath(path)
    // Non-image file: compact pill. Previewable files (markdown/text/code)
    // open the right-side preview panel; everything else downloads or
    // opens in a new tab as before.
    const previewable = isPreviewableFile(path) && !!onPreviewFile
    const pillClasses =
      "my-1.5 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1 text-xs text-foreground no-underline shadow-xs transition-colors hover:bg-accent"
    if (previewable) {
      rendered.push(
        <button
          key={`media-${index}`}
          type="button"
          onClick={() => onPreviewFile?.({ path, url: resolvedUrl, filename })}
          title={`Preview ${filename}`}
          className={cn(pillClasses, "cursor-pointer")}
        >
          <File className="size-3 shrink-0 text-muted-foreground" />
          <span className="max-w-[200px] truncate">{filename}</span>
          <Eye className="size-3 shrink-0 text-muted-foreground" />
        </button>,
      )
    } else {
      rendered.push(
        <a
          key={`media-${index}`}
          href={resolvedUrl}
          target="_blank"
          rel="noreferrer"
          title={`Download ${filename}`}
          className={pillClasses}
        >
          <File className="size-3 shrink-0 text-muted-foreground" />
          <span className="max-w-[200px] truncate">{filename}</span>
          <Download className="size-3 shrink-0 text-muted-foreground" />
        </a>,
      )
    }
    index += 1
  }

  return <>{rendered}</>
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [readAloudAvailable, setReadAloudAvailable] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  useMenuKeyboard(menuRef, closeMenu, menuOpen)

  useEffect(() => {
    const updateCapabilities = () => setReadAloudAvailable(Boolean(nativeCapabilities().readAloud && nativeBridge()?.speak))
    const handleTtsState = (event: Event) => {
      const detail = (event as CustomEvent<{ speaking?: boolean }>).detail
      setSpeaking(Boolean(detail?.speaking))
    }
    updateCapabilities()
    window.addEventListener("hermes:native-capabilities", updateCapabilities)
    window.addEventListener("hermes:native-tts-state", handleTtsState)
    return () => {
      window.removeEventListener("hermes:native-capabilities", updateCapabilities)
      window.removeEventListener("hermes:native-tts-state", handleTtsState)
    }
  }, [])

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

  const handleSpeak = () => {
    const bridge = nativeBridge()
    if (!bridge) return
    if (speaking) {
      bridge.stopSpeaking?.()
      setSpeaking(false)
    } else if (message.content.trim()) {
      bridge.speak?.(message.content)
      setSpeaking(true)
    }
  }

  return (
    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/msg:opacity-100 group-focus-within/msg:opacity-100">
      {message.token_usage && (
        (() => {
          const tu = message.token_usage
          const inputTok = tu.input_tokens || tu.input || 0
          const outputTok = tu.output_tokens || tu.output || 0
          const totalTok = tu.total_tokens || tu.total || inputTok + outputTok
          const cost = tu.estimated_cost_usd || tu.cost || 0
          // TPS: server-computed generation rate only (per-turn token
          // delta over actual stream time, tool gaps excluded). There is
          // deliberately NO wall-clock fallback: dividing output tokens by
          // the whole-turn duration (duration_ms, tools included) fabricates
          // single-digit "TPS" for tool-heavy turns, so messages without a
          // measured rate show no TPS at all rather than a wrong one.
          const tps = tu.tps > 0 ? Math.round(tu.tps) : 0
          return (
            <span
              className="mr-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground/60"
              title={`Input: ${inputTok.toLocaleString()} · Output: ${outputTok.toLocaleString()} · Total: ${totalTok.toLocaleString()}${cost > 0 ? ` · Cost: $${cost.toFixed(4)}` : ""}${tps > 0 ? ` · Est. TPS: ${tps}` : ""}`}
            >
              <span className="tabular-nums">{totalTok.toLocaleString()} tok</span>
              {inputTok > 0 && outputTok > 0 && (
                <>
                  <span className="inline-flex items-center gap-0.5" title={`${inputTok.toLocaleString()} input tokens`}>
                    <ArrowUp className="size-3 text-subtle" />
                    <span className="tabular-nums">{inputTok.toLocaleString()}</span>
                  </span>
                  <span className="text-subtle">·</span>
                  <span className="inline-flex items-center gap-0.5" title={`${outputTok.toLocaleString()} output tokens`}>
                    <ArrowDown className="size-3 text-subtle" />
                    <span className="tabular-nums">{outputTok.toLocaleString()}</span>
                  </span>
                </>
              )}
              {cost > 0 && (
                <span className="tabular-nums text-emerald-500/60">
                  ${cost.toFixed(4)}
                </span>
              )}
              {tps > 0 && (
                <span className="tabular-nums text-muted-foreground/60">
                  {tps} t/s
                </span>
              )}
            </span>
          )
        })()
      )}
      <Button variant="ghost" size="icon-xs" onClick={handleCopy} title="Copy message" aria-label="Copy message">
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </Button>
      {message.role === "assistant" && readAloudAvailable && (
        <Button variant="ghost" size="icon-xs" onClick={handleSpeak} title={speaking ? "Stop reading" : "Read aloud"} aria-label={speaking ? "Stop reading" : "Read aloud"}>
          {speaking ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
        </Button>
      )}
      {onBookmark && (
        <Button variant="ghost" size="icon-xs" onClick={() => onBookmark(message.id)} title={isBookmarked ? "Remove bookmark" : "Bookmark message"} aria-label={isBookmarked ? "Remove bookmark" : "Bookmark message"}>
          <Star className={cn("size-3", isBookmarked ? "fill-amber-600 text-amber-600 dark:fill-amber-400 dark:text-amber-400" : "")} />
        </Button>
      )}
      {(onEdit || onDelete) && (
        <div className="relative" ref={menuRef}>
          <Button variant="ghost" size="icon-xs" onClick={() => setMenuOpen((v) => !v)} title="More actions" aria-label="Message actions">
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
  onArtifactSidebar?: (code: string, language: string, title?: string) => void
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
            <span className="text-subtle">· {interaction.selected}</span>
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

  const rendered: React.ReactNode[] = []
  let index = 0
  while (index < attachments.length) {
    const attachment = attachments[index]
    const isImage = attachment.type?.startsWith("image/")

    if (isImage) {
      const items: ImageItem[] = []
      const start = index
      while (index < attachments.length && attachments[index].type?.startsWith("image/")) {
        const image = attachments[index]
        const url = image.url.startsWith("blob:") ? image.url : authedFileUrl(image.url)
        items.push({ src: url, alt: image.name, title: image.name })
        index += 1
      }
      rendered.push(<ImageCarousel key={`attachment-carousel-${start}`} items={items} />)
      continue
    }

    const url = attachment.url.startsWith("blob:")
      ? attachment.url
      : authedFileUrl(attachment.url)
    // Non-image: compact pill with size and type icon.
    const ext = (attachment.name || "").split(".").pop()?.toLowerCase() || ""
    const isPdf = ext === "pdf"
    const isCode = ["js", "ts", "tsx", "jsx", "py", "go", "rs", "java", "cpp", "c", "rb", "php", "swift", "kt", "scala", "sql", "sh", "yaml", "yml", "json", "xml", "toml", "css", "scss", "less", "html", "md"].includes(ext)

    rendered.push(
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
          <FileCode className="size-3 shrink-0 text-accent-text/70" />
        ) : (
          <File className="size-3 shrink-0 text-muted-foreground" />
        )}
        {ext && (
          <span className="shrink-0 rounded bg-muted/50 px-1 text-[9px] font-medium uppercase text-muted-foreground/70">
            {ext}
          </span>
        )}
        <span className="max-w-[160px] truncate">{attachment.name}</span>
        <span className="shrink-0 text-muted-foreground">
          {Math.max(1, Math.round((attachment.size || 0) / 1024))} KB
        </span>
        <Download className="size-3 shrink-0 text-muted-foreground" />
      </a>,
    )
    index += 1
  }

  return <div className="mb-3 flex flex-wrap items-start gap-2">{rendered}</div>
}

// ---------------------------------------------------------------------------
// ResponseVariantSelector — cycle through multiple response outputs
// ---------------------------------------------------------------------------

function ResponseVariantSelector({
  variantCount,
  variants,
  activeIndex,
  onChange,
  onFirstOpen,
  loading = false,
}: {
  variantCount: number
  variants?: ResponseVariant[]
  activeIndex: number
  onChange: (index: number) => void
  onFirstOpen?: () => void
  loading?: boolean
}) {
  if (variantCount <= 1) return null
  const idx = Math.max(0, Math.min(activeIndex, variantCount - 1))
  const handlePrev = () => {
    onFirstOpen?.()
    onChange(Math.max(0, idx - 1))
  }
  const handleNext = () => {
    onFirstOpen?.()
    onChange(Math.min(variantCount - 1, idx + 1))
  }
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground mt-1">
      <button
        onClick={handlePrev}
        disabled={idx === 0}
        className="p-0.5 rounded hover:bg-accent/50 disabled:opacity-30 disabled:cursor-default"
        aria-label="Previous response"
      >
        <ChevronLeft className="size-3.5" />
      </button>
      <span className="tabular-nums flex items-center gap-1">
        {idx + 1}/{variantCount}
        {loading && !variants && <Loader2 className="size-3 animate-spin" />}
      </span>
      <button
        onClick={handleNext}
        disabled={idx === variantCount - 1}
        className="p-0.5 rounded hover:bg-accent/50 disabled:opacity-30 disabled:cursor-default"
        aria-label="Next response"
      >
        <ChevronRight className="size-3.5" />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// (SubagentToggleButton removed — completed messages now use the inline
// SubagentPanel directly, mirroring SourcesPanel.)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// MessageRow — renders a single message
// ---------------------------------------------------------------------------

function MessageRow({
  message,
  sessionId,
  onAction,
  onArtifactSidebar,
  onPreviewFile,
  onSuggestionClick,
  onEdit,
  onDelete,
  onBookmark,
  messageIndex,
  scrollToMessageId,
  startTimeMs,
}: {
  message: ChatMessage
  sessionId?: string
  onAction?: (interactionId: string, value: string) => Promise<void> | void
  onArtifactSidebar?: (code: string, language: string, title?: string) => void
  onPreviewFile?: (file: PreviewFile) => void
  onSuggestionClick?: (text: string) => void
  onEdit?: (id: string) => void
  onDelete?: (id: string) => void
  onBookmark?: (id: string) => void
  messageIndex?: number
  scrollToMessageId?: string | null
  /** Epoch ms of the nearest preceding user message — start of the thought timer. */
  startTimeMs?: number
}) {
  const isUser = message.role === "user"
  const isStreaming = message.streaming === true
  // Long user messages (>500 chars) collapse by default with an expand toggle.
  const contentText = message.content ?? ""
  const isLongUserMessage = isUser && contentText.length > USER_MESSAGE_COLLAPSE_CHARS
  const [userMessageExpanded, setUserMessageExpanded] = useState(false)
  const userBodyText = useMemo(() => {
    if (!isLongUserMessage || userMessageExpanded) return contentText
    const sliced = contentText.slice(0, USER_MESSAGE_COLLAPSE_CHARS)
    const cut = sliced.lastIndexOf(" ")
    return (cut > 0 ? sliced.slice(0, cut) : sliced).trimEnd() + " …"
  }, [contentText, isLongUserMessage, userMessageExpanded])
  // When a message transitions from streaming placeholder to committed message,
  // suppress the enter animation so it appears in place rather than popping in.
  const justStreamed = (message as any).justStreamed === true
  const rowRef = useRef<HTMLDivElement>(null)

  // Highlight + scroll into view when this is the target message
  useEffect(() => {
    if (scrollToMessageId && message.id === scrollToMessageId && rowRef.current) {
      rowRef.current.scrollIntoView({ behavior: "smooth", block: "center" })
      rowRef.current.classList.add("bookmark-highlight")
      const timer = setTimeout(() => {
        rowRef.current?.classList.remove("bookmark-highlight")
      }, 2000)
      return () => clearTimeout(timer)
    }
  }, [scrollToMessageId, message.id])
  // Response variant state: defaults to last (latest) variant, user can cycle.
  // Persisted messages carry only variant_count (bodies lazy-loaded via /extras
  // on first picker interaction); streaming messages carry responseVariants
  // inline, which stay in memory and never touch the DB.
  const variants = (message as any).responseVariants as ResponseVariant[] | undefined
  const variantCount = (message as any).variant_count ?? variants?.length ?? 0
  // Lazy extras (thinking trace + variant bodies), fetched once and cached.
  const [extras, setExtras] = useState<MessageExtras | null>(null)
  const extrasRef = useRef<MessageExtras | null>(null)
  const [extrasLoading, setExtrasLoading] = useState(false)
  const loadExtras = useCallback(async () => {
    // The streaming placeholder has no server-side message yet, so do not
    // lazy-load extras for it (the active session endpoint would return 404).
    const needsVariants = variantCount > 1 && !variants
    const needsRichFields = Boolean(
      (message.has_thinking && !message.thinking) ||
      (message.has_interactions && !message.interactions) ||
      (message.has_blocks && !message.blocks) ||
      (message.has_sources && !message.sources) ||
      (message.has_subagents && !message.subagents),
    )
    if (
      extrasRef.current ||
      extrasLoading ||
      !sessionId ||
      !message.id ||
      isStreaming ||
      message.id === "streaming" ||
      (!needsVariants && !needsRichFields)
    ) return
    setExtrasLoading(true)
    try {
      const data = await fetchMessageExtras(sessionId, message.id)
      extrasRef.current = data
      setExtras(data)
    } catch {
      // Leave unloaded; the next interaction retries.
    } finally {
      setExtrasLoading(false)
    }
  }, [sessionId, message.id, extrasLoading, isStreaming, message.has_thinking, message.thinking, message.has_interactions, message.interactions, message.has_blocks, message.blocks, message.has_sources, message.sources, message.has_subagents, message.subagents, variantCount, variants])
  const [variantIndex, setVariantIndex] = useState(() =>
    variantCount > 1 ? variantCount - 1 : 0
  )
  // When a new message arrives (inline variants change), snap to the latest
  useEffect(() => {
    if (variants && variants.length > 0) {
      setVariantIndex(variants.length - 1)
    }
  }, [variants?.length])

  // Select the active variant's data, falling back to the message itself.
  // Reasoning/blocks are kept at the message level because variants split
  // content at tool-call boundaries, but the thinking trace spans the whole
  // turn and should not be truncated to a single segment.
  const loadedVariants = extras?.responseVariants ?? variants
  const activeVariant = loadedVariants && loadedVariants.length > 1 ? loadedVariants[variantIndex] : null
  const displayContent = activeVariant ? activeVariant.content : message.content
  const displayThinking = message.thinking || extras?.thinking || ""
  const displayInteractions =
    activeVariant && activeVariant.interactions
      ? activeVariant.interactions
      : extras?.interactions ?? message.interactions
  const displayBlocks = extras?.blocks ?? message.blocks

  const parsed = useMemo(
    () => extractThinking(displayContent, displayThinking),
    [displayContent, displayThinking],
  )

  // Elapsed thought time: from the preceding user message to this final
  // response. Only meaningful once the message is committed (has a timestamp) —
  // the streaming placeholder has none, so this stays undefined mid-stream.
  const thoughtElapsedMs = useMemo(() => {
    if (startTimeMs === undefined || !message.timestamp) return undefined
    const endMs = new Date(message.timestamp).getTime()
    if (!Number.isFinite(endMs)) return undefined
    return Math.max(0, endMs - startTimeMs)
  }, [startTimeMs, message.timestamp])

  // Parse MEDIA: markers out of the message content, excluding reasoning blocks.
  // Reasoning is stripped first so that internal MEDIA references in thinking
  // text don't produce false-positive attachment pills.
  const contentForMedia = useMemo(() => {
    const raw = displayContent || ""
    const { cleaned } = stripReasoning(raw)
    return cleaned
  }, [displayContent])
  const mediaSegments = useMemo(
    () => parseMediaMarkers(contentForMedia),
    [contentForMedia],
  )
  // Text-only content for copy (strip MEDIA markers and emoji-prefixed markers)
  const textOnlyContent = useMemo(
    () => parsed.content.replace(/^(?:MEDIA:|🖼️\s*Image:\s*|🎬\s*Video:\s*|🎵\s*Audio:\s*|📄\s*File:\s*|📎\s*File:\s*).+$/gm, "").trim(),
    [parsed.content],
  )

  // Sources reordered so the panel numbering matches the [n](url) citations in
  // the text (cited sources first, by citation number; uncited after). Kept
  // raw while streaming — citation set isn't final until the message commits,
  // and the panel only renders when streaming finishes anyway.
  const rawSources = (extras?.sources ?? message.sources) as Source[] | undefined
  const subagents = extras?.subagents ?? message.subagents
  const orderedSources = useMemo(() => {
    if (isStreaming || !rawSources?.length) return rawSources
    return orderSourcesByCitations(rawSources, textOnlyContent)
  }, [rawSources, isStreaming, textOnlyContent])

  if (isUser) {
    return (
      <motion.article
      ref={rowRef}
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 280, damping: 24 }}
      className="group/msg flex justify-end px-4 py-3"
    >
      <div className="flex max-w-[85%] flex-col items-end gap-2 sm:max-w-[72%]">
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-6 text-primary-foreground shadow-sm">
          <AttachmentList attachments={message.attachments} />
          <p className="message-content whitespace-pre-wrap break-words">{userBodyText}</p>
          {isLongUserMessage && (
            <button
              type="button"
              onClick={() => setUserMessageExpanded((v) => !v)}
              className="mt-1.5 flex items-center gap-1 text-xs font-medium text-primary-foreground/70 transition-colors hover:text-primary-foreground"
            >
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform",
                  userMessageExpanded && "rotate-180",
                )}
              />
              {userMessageExpanded ? "Show less" : "Show full message"}
            </button>
          )}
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
      ref={rowRef}
      initial={justStreamed ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={justStreamed ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 22 }}
      className="group/msg px-4 py-4"
    >
      <div className="mx-auto max-w-3xl">
        {!isStreaming && message.model && (
          <div className="mb-2">
            <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground/60 border-border/30 px-1.5 py-0">
              {message.model}
            </Badge>
          </div>
        )}
        <div className="message-content min-w-0">
          {/* The reasoning disclosure belongs to the complete assistant turn,
              not an individual response variant. Its inputs are message-scoped,
              so changing < 1/N > can only change the response text below it. */}
          <ThinkingDisclosure
            thinking={parsed.thinking}
            streaming={isStreaming}
            interactions={displayInteractions}
            blocks={displayBlocks}
            truncated={message.reasoningTruncated}
            elapsedMs={thoughtElapsedMs}
            startTimeMs={startTimeMs}
            hasThinking={Boolean(message.has_thinking) && !message.thinking}
            hasInteractions={Boolean(message.has_interactions) && !message.interactions}
            hasBlocks={Boolean(message.has_blocks) && !message.blocks}
            thinkingLoading={extrasLoading}
            onOpenThinking={loadExtras}
          />
          <TodoDisclosure
            todos={extractTodos(message, displayBlocks)}
            streaming={isStreaming}
          />
          <AttachmentList attachments={message.attachments} />
          {mediaSegments.length > 0 && mediaSegments.some((s) => s.type === "text" || s.type === "media") ? (
            <InlineMediaRenderer segments={mediaSegments} streaming={isStreaming} onArtifactSidebar={onArtifactSidebar} onPreviewFile={onPreviewFile} onSuggestionClick={onSuggestionClick} sources={orderedSources} />
          ) : null}
          {displayInteractions
            ?.filter((i) => i.kind !== "tool_call")
            .map((interaction) => (
              <InteractionPanel
                key={interaction.id}
                interaction={interaction}
                onAction={onAction}
                onArtifactSidebar={onArtifactSidebar}
              />
            ))}
          {variantCount > 1 && (
            <ResponseVariantSelector
              variantCount={variantCount}
              variants={loadedVariants}
              activeIndex={variantIndex}
              onChange={setVariantIndex}
              onFirstOpen={loadExtras}
              loading={extrasLoading}
            />
          )}
          {/* ── Inline sources panel (per-message) ── */}
          {!isStreaming && orderedSources && orderedSources.length > 0 && (
            <div className="mt-3">
              <SourcesPanel sources={orderedSources} />
            </div>
          )}
          {!isStreaming && message.has_sources && !rawSources?.length && !extras && (
            <button
              type="button"
              onClick={() => void loadExtras()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-card/40 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Globe className="size-3.5" />
              {extrasLoading ? "Loading sources…" : "Show sources"}
            </button>
          )}
          {/* ── Subagent activity panel ── */}
          {(() => {
            if (!subagents || subagents.length === 0) return null
            // Inline collapsible panel for both streaming and completed messages,
            // mirroring how SourcesPanel renders inline under the message.
            return (
              <div className="mt-3">
                <SubagentPanel subagents={subagents} streaming={isStreaming} />
              </div>
            )
          })()}
          {!isStreaming && message.has_subagents && !subagents?.length && !extras && (
            <button
              type="button"
              onClick={() => void loadExtras()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-card/40 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Layers className="size-3.5" />
              {extrasLoading ? "Loading delegated work…" : "Show delegated work"}
            </button>
          )}
          <div className="mt-2 flex items-center gap-2">
            <span className="text-xs text-muted-foreground/60">{formatTime(message.timestamp)}</span>
            <MessageActions message={{ ...message, content: textOnlyContent }} onEdit={onEdit} onDelete={onDelete} onBookmark={onBookmark} isBookmarked={message.bookmarked} />
          </div>
        </div>
      </div>
    </motion.article>
  )
}

// ---------------------------------------------------------------------------
// MessageList — the main exported component
// ---------------------------------------------------------------------------

export default React.memo(function MessageList({ messages, sessionId, onAction, onArtifactSidebar, onSuggestionClick, onPreviewFile, onEdit, onDelete, onBookmark, scrollToMessageId, timerStartMs }: MessageListProps) {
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
        {messages.map((msg, idx) => {
          // Thought-timer start: the timestamp of the nearest preceding user
          // message, falling back to the list-level timerStartMs (used for the
          // streaming placeholder, which has no preceding user message in its
          // single-message list). Only assistant rows consume it.
          let startTimeMs: number | undefined
          for (let i = idx - 1; i >= 0; i -= 1) {
            if (messages[i].role !== "user") continue
            const userTime = new Date(messages[i].timestamp).getTime()
            if (Number.isFinite(userTime)) startTimeMs = userTime
            break
          }
          const rowStartTimeMs = startTimeMs ?? timerStartMs
          return (
            <MessageRow
              key={msg.id || `${msg.role}-${idx}`}
              message={msg}
              sessionId={sessionId}
              onAction={onAction}
              onArtifactSidebar={onArtifactSidebar}
              onSuggestionClick={onSuggestionClick}
              onPreviewFile={onPreviewFile}
              onEdit={onEdit}
              onDelete={onDelete}
              onBookmark={onBookmark}
              messageIndex={idx}
              scrollToMessageId={scrollToMessageId}
              startTimeMs={rowStartTimeMs}
            />
          )
        })}
      </AnimatePresence>
    </div>
  )
})
