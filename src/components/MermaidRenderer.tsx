import { memo, useCallback, useEffect, useId, useRef, useState } from "react"
import { AlertTriangle, Check, Copy, Maximize2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

interface MermaidRendererProps {
  code: string
  /**
   * True while the surrounding message is still streaming. While set, the
   * diagram source is frozen at the first value the component receives —
   * splitStreamingTail only hands a *closed* fence to the renderer, so that
   * first value is the complete diagram. Text streaming in after the fence
   * then can't re-trigger the async mermaid parse (the source of the
   * per-delta "flash"): the card stays put until streaming finishes.
   */
  streaming?: boolean
}

/**
 * MermaidRenderer — renders ```mermaid / ```flowchart / ```diagram fenced
 * blocks as SVG diagrams.
 *
 * Styling deliberately matches ChartWidget (rounded card, same border/bg/
 * shadow, my-3 spacing) so diagrams and charts read as one family of
 * in-line renderers, rather than a header-laden box. Copy + fullscreen
 * buttons are small corner affordances instead of a header row. The
 * fullscreen viewer reuses the ImageViewer pattern from MessageList: drag
 * to pan (when zoomed in), wheel / double-click to zoom, % scale badge,
 * Escape or the close button to dismiss.
 */
function MermaidRenderer({ code, streaming }: MermaidRendererProps) {
  const reactId = useId()
  const renderId = `mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  // Frozen at mount while streaming: the first code received is the complete
  // closed-fence source, so the diagram parses exactly once and stays put
  // while the rest of the message streams in. When streaming ends the live
  // `code` is used again (it equals the frozen value, so no re-parse).
  const [frozenCode, setFrozenCode] = useState<string | null>(() =>
    streaming ? code : null,
  )
  const [svg, setSvg] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

  // Fullscreen viewer state — mirrors ImageViewer in MessageList.tsx
  const [viewerOpen, setViewerOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const panStart = useRef({ x: 0, y: 0 })
  const containerRef = useRef<HTMLDivElement>(null)

  const effectiveCode = streaming && frozenCode !== null ? frozenCode : code

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    import("mermaid")
      .then(({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
          flowchart: {
            htmlLabels: false,
            curve: "basis",
          },
        })
        return mermaid.render(renderId, effectiveCode)
      })
      .then(({ svg }) => {
        if (cancelled) return
        setSvg(svg)
        setError("")
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setSvg("")
        setError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [effectiveCode, renderId])

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(effectiveCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [effectiveCode])

  // Reset zoom when the viewer opens
  useEffect(() => {
    if (viewerOpen) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
    }
  }, [viewerOpen])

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
    // Recenter when returning to 1:1 — otherwise a stale pan offset
    // leaves the diagram off-centre after zooming back out.
    setPan({ x: 0, y: 0 })
  }, [])

  const controlsVisible = !error && !loading

  // Mermaid pins an inline `style="max-width: <viewBox width>px"` on the SVG
  // (it renders diagrams at natural size). Inline styles beat any Tailwind
  // class, so the fullscreen viewer can never scale up — strip the cap for
  // the viewer copy and let the viewer's own max-width classes take over.
  const viewerSvg = svg.replace(/max-width:\s*[\d.]+px/g, "max-width: none")

  return (
    <Dialog open={viewerOpen} onOpenChange={setViewerOpen}>
      <div className="group relative my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
        {controlsVisible && (
          <div className="absolute right-2 top-2 flex gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleCopy}
              title="Copy diagram source"
              className="text-muted-foreground opacity-70 transition-opacity hover:opacity-100"
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            </Button>
            <DialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Fullscreen"
                className="text-muted-foreground opacity-70 transition-opacity hover:opacity-100"
              >
                <Maximize2 className="size-4" />
              </Button>
            </DialogTrigger>
          </div>
        )}
        {loading ? (
          <div className="flex h-[160px] items-center justify-center text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              <span className="size-2 animate-pulse rounded-full bg-primary/70" />
              Rendering diagram…
            </span>
          </div>
        ) : error ? (
          <div className="flex gap-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <pre className="m-0 whitespace-pre-wrap font-mono text-xs">{error}</pre>
          </div>
        ) : (
          <div
            className="overflow-x-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )}
      </div>

      {controlsVisible && (
        <DialogContent
          className="max-w-[95vw] border-0 bg-transparent p-0 shadow-none sm:max-w-[90vw]"
          onOpenAutoFocus={(e) => e.preventDefault()}
          hideDefaultClose
        >
          <DialogTitle className="sr-only">Diagram viewer</DialogTitle>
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
              <div
                className="w-full [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[85vh] [&_svg]:max-w-[85vw]"
                style={{
                  transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`,
                  transformOrigin: "center center",
                  transition: "transform 0.35s cubic-bezier(0.25, 0.1, 0.25, 1)",
                  userSelect: "none",
                }}
                dangerouslySetInnerHTML={{ __html: viewerSvg }}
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
              <button
                type="button"
                onClick={handleCopy}
                className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
                title="Copy diagram source"
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </button>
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
      )}
    </Dialog>
  )
}

export default memo(MermaidRenderer)
