export interface MarkdownFence {
  marker: string
  info: string
}

export interface StreamingReasoningState {
  maxChars: number
  source: string
  fenceAtStart: MarkdownFence | null
  truncated: boolean
  markdown: string
}

const FENCE_LINE = /^(?: {0,3})(`{3,}|~{3,})([^\n]*)$/

function advanceFence(text: string, initial: MarkdownFence | null): MarkdownFence | null {
  let fence = initial
  for (const line of text.split("\n")) {
    const match = FENCE_LINE.exec(line)
    if (!match) continue

    const marker = match[1]
    if (fence) {
      if (marker[0] === fence.marker[0] && marker.length >= fence.marker.length) {
        fence = null
      }
      continue
    }

    fence = { marker, info: match[2].trim() }
  }
  return fence
}

function fenceOpening(fence: MarkdownFence): string {
  return `${fence.marker}${fence.info}`
}

function buildMarkdown(source: string, fenceAtStart: MarkdownFence | null): string {
  const fenceAtEnd = advanceFence(source, fenceAtStart)
  const prefix = fenceAtStart ? `${fenceOpening(fenceAtStart)}\n` : ""
  const suffix = fenceAtEnd ? `${source.endsWith("\n") ? "" : "\n"}${fenceAtEnd.marker}` : ""
  return `${prefix}${source}${suffix}`
}

export function createStreamingReasoningState(maxChars = 16 * 1024): StreamingReasoningState {
  return {
    maxChars,
    source: "",
    fenceAtStart: null,
    truncated: false,
    markdown: "",
  }
}

/**
 * Append an SSE reasoning delta while keeping the renderable source window
 * bounded. The full transcript is intentionally retained by the caller for
 * persistence; this state is solely the live display window.
 */
export function appendStreamingReasoning(
  previous: StreamingReasoningState,
  delta: string,
): StreamingReasoningState {
  if (!delta) return previous

  let source = previous.source + delta
  let fenceAtStart = previous.fenceAtStart
  let truncated = previous.truncated

  if (source.length > previous.maxChars) {
    const desiredStart = source.length - previous.maxChars
    const nextNewline = source.indexOf("\n", desiredStart)
    const cutAt = nextNewline === -1 ? desiredStart : nextNewline + 1
    fenceAtStart = advanceFence(source.slice(0, cutAt), fenceAtStart)
    source = source.slice(cutAt)
    truncated = true
  }

  return {
    maxChars: previous.maxChars,
    source,
    fenceAtStart,
    truncated,
    markdown: buildMarkdown(source, fenceAtStart),
  }
}
