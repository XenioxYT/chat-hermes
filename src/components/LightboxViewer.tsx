import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { X } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface LightboxViewerProps {
  /** Accessible dialog title (rendered sr-only) */
  title: string
  /** Element that opens the viewer — wrapped in a DialogTrigger */
  trigger: ReactNode
  /** Extra toolbar actions rendered before the close button */
  toolbar?: ReactNode
  /**
   * The zoomable content (an <img>, an SVG, …). Size it with its own max-*
   * classes; the viewer wraps it in a shrink-wrapped, centred stage. Clicking
   * the dark backdrop anywhere (not just the content) closes the viewer.
   */
  children: ReactNode
}

/**
 * LightboxViewer — shared fullscreen zoom/pan lightbox used by the image
 * viewer (MessageList) and the mermaid fullscreen viewer (MermaidRenderer).
 *
 * Behaviours:
 *  - Click anywhere on the dark backdrop to close (drag-to-pan is exempted).
 *  - Wheel zooms in/out around the centre (non-passive listener, so the
 *    page underneath doesn't scroll); zoom is clamped to [1, 5].
 *  - Drag to pan when zoomed in; pan is clamped so content can't be lost
 *    off-screen. Cursor reflects the mode (zoom-in / grab / grabbing).
 *  - Double-click toggles 1x ↔ 2x; zoom resets and recentres on dismiss.
 *  - Toolbar: zoom out, zoom in, reset, optional extra actions, close.
 *    Escape (Radix default) also closes.
 */
function LightboxViewer({ title, trigger, toolbar, children }: LightboxViewerProps) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const zoomRef = useRef(1)
  const panStart = useRef({ x: 0, y: 0 })
  // True when the current pointer gesture moved enough to count as a drag —
  // a backdrop drag pans the image, so its release-click must not close.
  const didPanRef = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  // Keep zoomRef in sync for the native wheel listener, which can't read state.
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  // Reset zoom/pan when the viewer opens
  useEffect(() => {
    if (open) {
      zoomRef.current = 1
      setZoom(1)
      setPan({ x: 0, y: 0 })
      didPanRef.current = false
    }
  }, [open])

  /** Clamp pan so the scaled content can't be dragged entirely off-screen. */
  const clampPan = useCallback((p: { x: number; y: number }, z: number) => {
    if (z <= 1) return { x: 0, y: 0 }
    const cw = containerRef.current?.clientWidth ?? 0
    const ch = containerRef.current?.clientHeight ?? 0
    const iw = contentRef.current?.clientWidth ?? 0
    const ih = contentRef.current?.clientHeight ?? 0
    // Content is centred, so at scale z it overflows by (size*z - viewport)/2
    // on each side — that's the maximum sensible pan.
    const maxX = Math.max(0, (iw * z - cw) / 2)
    const maxY = Math.max(0, (ih * z - ch) / 2)
    return {
      x: Math.min(Math.max(p.x, -maxX), maxX),
      y: Math.min(Math.max(p.y, -maxY), maxY),
    }
  }, [])

  const applyZoom = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(next, 1), 5)
      zoomRef.current = clamped
      setZoom(clamped)
      setPan((p) => clampPan(p, clamped))
    },
    [clampPan],
  )

  const resetZoom = useCallback(() => {
    zoomRef.current = 1
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  // Native non-passive wheel listener so preventDefault actually stops the
  // page behind the lightbox from scrolling while zooming. The listener must
  // attach when the dialog content mounts (containerRef is null while closed),
  // hence the `open` dependency.
  useEffect(() => {
    if (!open) return
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // Scroll up / trackpad-pinch-out (deltaY < 0) zooms in.
      applyZoom(zoomRef.current + (e.deltaY > 0 ? -0.1 : 0.1))
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [open, applyZoom])

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (zoomRef.current > 1) {
        didPanRef.current = false
        setIsPanning(true)
        panStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
        try {
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        } catch {
          // Pointer may already be gone (e.g. rapid open/close) — panning
          // still works via the move/up handlers on the container.
        }
      }
    },
    [pan],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isPanning) return
      const dx = e.clientX - panStart.current.x - pan.x
      const dy = e.clientY - panStart.current.y - pan.y
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didPanRef.current = true
      setPan(clampPan({ x: e.clientX - panStart.current.x, y: e.clientY - panStart.current.y }, zoomRef.current))
    },
    [isPanning, pan, clampPan],
  )

  const endPan = useCallback(() => setIsPanning(false), [])

  const handleDoubleClick = useCallback(() => {
    applyZoom(zoomRef.current > 1 ? 1 : 2)
  }, [applyZoom])

  /**
   * Click on the image toggles zoom: in at 1x, back out when zoomed.
   * A click that ends a drag is ignored. Double-clicks compose with this
   * (each click toggles), netting out to the expected zoom-in/out result.
   */
  const handleContentClick = useCallback(() => {
    if (didPanRef.current) return
    applyZoom(zoomRef.current > 1 ? 1 : 2)
  }, [applyZoom])

  /** Close when the click lands on the backdrop (not content/toolbar/badge). */
  const handleStageClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target !== stageRef.current) return
      if (didPanRef.current) return
      setOpen(false)
    },
    [],
  )

  const cursorClass = zoom === 1 ? "cursor-zoom-in" : isPanning ? "cursor-grabbing" : "cursor-grab"

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className="max-w-[95vw] border-0 bg-transparent p-0 shadow-none sm:max-w-[90vw]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        hideDefaultClose
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div
          ref={containerRef}
          className={cn(
            "relative flex h-[90vh] w-[90vw] touch-none select-none overflow-hidden bg-black/80",
            cursorClass,
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onDoubleClick={handleDoubleClick}
        >
          <div
            ref={stageRef}
            onClick={handleStageClick}
            className="flex h-full w-full items-center justify-center"
          >
            <div
              ref={contentRef}
              className="w-fit"
              onClick={handleContentClick}
              style={{
                transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`,
                transformOrigin: "center center",
                // No transition while actively panning — otherwise the image
                // trails the cursor by the transition duration.
                transition: isPanning ? "none" : "transform 0.35s cubic-bezier(0.25, 0.1, 0.25, 1)",
              }}
            >
              {children}
            </div>
          </div>
          <div className="absolute right-3 top-3 flex gap-2">
            <button
              type="button"
              onClick={() => applyZoom(zoomRef.current - 0.5)}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Zoom out"
            >
              <span className="text-lg font-bold leading-none">−</span>
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoomRef.current + 0.5)}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Zoom in"
            >
              <span className="text-lg font-bold leading-none">+</span>
            </button>
            <button
              type="button"
              onClick={resetZoom}
              className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              title="Reset zoom"
            >
              <span className="text-xs font-bold leading-none">1:1</span>
            </button>
            {toolbar}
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

export default LightboxViewer
