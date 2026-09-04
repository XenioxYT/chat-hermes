import { useCallback, useEffect, useRef, useState, type ReactNode, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, X } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface LightboxViewerProps {
  /** Accessible dialog title. */
  title: string
  /** Element that opens the viewer, wrapped in a DialogTrigger. */
  trigger: ReactNode
  /** Extra toolbar actions rendered alongside the viewer controls. */
  toolbar?: ReactNode
  /** The zoomable content, such as an image or rendered SVG. */
  children: ReactNode
  /** Optional carousel navigation. The viewer remains useful without it. */
  onPrevious?: () => void
  onNext?: () => void
  canPrevious?: boolean
  canNext?: boolean
  counter?: string
  /** Changes when the displayed slide changes, resetting zoom and pan. */
  contentKey?: string
}

type Point = { x: number; y: number }
type Size = { width: number; height: number }
type PinchStart = { distance: number; zoom: number; midpoint: Point; pan: Point }

const MIN_ZOOM = 1
const MAX_ZOOM = 8
const ZOOM_STEP = 0.25

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * A real image/diagram viewport rather than a small centred modal.
 *
 * The stage owns all pan and zoom behaviour. Content is kept at its natural
 * untransformed size, then translated and scaled with one transform. That
 * makes the pan bounds predictable and avoids the old scale/translate order
 * making the drag distance feel wrong.
 */
function LightboxViewer({
  title,
  trigger,
  toolbar,
  children,
  onPrevious,
  onNext,
  canPrevious = Boolean(onPrevious),
  canNext = Boolean(onNext),
  counter,
  contentKey,
}: LightboxViewerProps) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)

  const viewportRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(MIN_ZOOM)
  const panRef = useRef<Point>({ x: 0, y: 0 })
  const viewportSizeRef = useRef<Size>({ width: 0, height: 0 })
  const contentSizeRef = useRef<Size>({ width: 0, height: 0 })
  const pointerStartRef = useRef<Point>({ x: 0, y: 0 })
  const panStartRef = useRef<Point>({ x: 0, y: 0 })
  const pointerIdRef = useRef<number | null>(null)
  const activePointersRef = useRef<Map<number, Point>>(new Map())
  const pinchStartRef = useRef<PinchStart | null>(null)
  const didPanRef = useRef(false)
  const measureFrameRef = useRef<number | null>(null)

  const setPanValue = useCallback((next: Point) => {
    const { width: viewportWidth, height: viewportHeight } = viewportSizeRef.current
    const { width: contentWidth, height: contentHeight } = contentSizeRef.current
    const z = zoomRef.current
    const maxX = Math.max(0, (contentWidth * z - viewportWidth) / 2)
    const maxY = Math.max(0, (contentHeight * z - viewportHeight) / 2)
    const clamped = {
      x: clamp(next.x, -maxX, maxX),
      y: clamp(next.y, -maxY, maxY),
    }
    panRef.current = clamped
    setPan(clamped)
  }, [])

  const measureLayout = useCallback(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport || !content) return
    viewportSizeRef.current = {
      width: viewport.clientWidth,
      height: viewport.clientHeight,
    }
    contentSizeRef.current = {
      // offsetWidth/offsetHeight deliberately ignore the transform.
      width: content.offsetWidth,
      height: content.offsetHeight,
    }
    setPanValue(panRef.current)
  }, [setPanValue])

  const scheduleMeasure = useCallback(() => {
    if (measureFrameRef.current !== null) cancelAnimationFrame(measureFrameRef.current)
    measureFrameRef.current = requestAnimationFrame(() => {
      measureFrameRef.current = null
      measureLayout()
    })
  }, [measureLayout])

  const reset = useCallback(() => {
    zoomRef.current = MIN_ZOOM
    panRef.current = { x: 0, y: 0 }
    setZoom(MIN_ZOOM)
    setPan({ x: 0, y: 0 })
    activePointersRef.current.clear()
    pinchStartRef.current = null
    pointerIdRef.current = null
    didPanRef.current = false
    scheduleMeasure()
  }, [scheduleMeasure])

  const applyZoom = useCallback(
    (requestedZoom: number, focus?: { clientX: number; clientY: number }) => {
      const oldZoom = zoomRef.current
      const nextZoom = clamp(requestedZoom, MIN_ZOOM, MAX_ZOOM)
      didPanRef.current = false
      if (nextZoom === oldZoom) return

      let nextPan = panRef.current
      if (focus && viewportRef.current) {
        const rect = viewportRef.current.getBoundingClientRect()
        const focusPoint = {
          x: focus.clientX - rect.left - rect.width / 2,
          y: focus.clientY - rect.top - rect.height / 2,
        }
        const ratio = nextZoom / oldZoom
        nextPan = {
          x: focusPoint.x - (focusPoint.x - panRef.current.x) * ratio,
          y: focusPoint.y - (focusPoint.y - panRef.current.y) * ratio,
        }
      }

      zoomRef.current = nextZoom
      setZoom(nextZoom)
      setPanValue(nextPan)
    },
    [setPanValue],
  )

  useEffect(() => {
    if (!open) return
    reset()
    const focusFrame = requestAnimationFrame(() => viewportRef.current?.focus())
    return () => cancelAnimationFrame(focusFrame)
  }, [open, contentKey, reset])

  useEffect(() => {
    if (!open) return
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport || !content) return

    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(viewport)
    observer.observe(content)
    scheduleMeasure()
    return () => {
      observer.disconnect()
      if (measureFrameRef.current !== null) {
        cancelAnimationFrame(measureFrameRef.current)
        measureFrameRef.current = null
      }
    }
  }, [open, children, scheduleMeasure])

  useEffect(() => {
    if (!open) return
    const viewport = viewportRef.current
    if (!viewport) return

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const direction = event.deltaY > 0 ? -1 : 1
      const amount = event.ctrlKey ? ZOOM_STEP * 1.5 : ZOOM_STEP
      applyZoom(zoomRef.current + direction * amount, {
        clientX: event.clientX,
        clientY: event.clientY,
      })
    }

    viewport.addEventListener("wheel", handleWheel, { passive: false })
    return () => viewport.removeEventListener("wheel", handleWheel)
  }, [open, applyZoom])

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    didPanRef.current = false
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest("button, a")) return
    event.preventDefault()

    const pointer = { x: event.clientX, y: event.clientY }
    activePointersRef.current.set(event.pointerId, pointer)
    event.currentTarget.setPointerCapture(event.pointerId)

    const pointers = [...activePointersRef.current.values()]
    if (pointers.length >= 2) {
      const [first, second] = pointers
      const distance = Math.hypot(second.x - first.x, second.y - first.y)
      if (distance > 0) {
        pinchStartRef.current = {
          distance,
          zoom: zoomRef.current,
          midpoint: {
            x: (first.x + second.x) / 2,
            y: (first.y + second.y) / 2,
          },
          pan: panRef.current,
        }
        pointerIdRef.current = null
        setIsPanning(false)
      }
      return
    }

    if (zoomRef.current <= MIN_ZOOM) return
    pointerIdRef.current = event.pointerId
    pointerStartRef.current = pointer
    panStartRef.current = panRef.current
    setIsPanning(true)
  }, [])

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const activePointers = activePointersRef.current
      if (!activePointers.has(event.pointerId)) return
      event.preventDefault()
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

      const pinchStart = pinchStartRef.current
      const pointers = [...activePointers.values()]
      if (pinchStart && pointers.length >= 2 && viewportRef.current) {
        const [first, second] = pointers
        const distance = Math.hypot(second.x - first.x, second.y - first.y)
        const midpoint = {
          x: (first.x + second.x) / 2,
          y: (first.y + second.y) / 2,
        }
        const nextZoom = clamp(pinchStart.zoom * (distance / pinchStart.distance), MIN_ZOOM, MAX_ZOOM)
        const rect = viewportRef.current.getBoundingClientRect()
        const initialFocus = {
          x: pinchStart.midpoint.x - rect.left - rect.width / 2,
          y: pinchStart.midpoint.y - rect.top - rect.height / 2,
        }
        const contentPoint = {
          x: (initialFocus.x - pinchStart.pan.x) / pinchStart.zoom,
          y: (initialFocus.y - pinchStart.pan.y) / pinchStart.zoom,
        }
        const currentFocus = {
          x: midpoint.x - rect.left - rect.width / 2,
          y: midpoint.y - rect.top - rect.height / 2,
        }
        zoomRef.current = nextZoom
        setZoom(nextZoom)
        setPanValue({
          x: currentFocus.x - contentPoint.x * nextZoom,
          y: currentFocus.y - contentPoint.y * nextZoom,
        })
        didPanRef.current = true
        return
      }

      if (!isPanning || pointerIdRef.current !== event.pointerId) return
      const dx = event.clientX - pointerStartRef.current.x
      const dy = event.clientY - pointerStartRef.current.y
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didPanRef.current = true
      setPanValue({
        x: panStartRef.current.x + dx,
        y: panStartRef.current.y + dy,
      })
    },
    [isPanning, setPanValue],
  )

  const endPointer = useCallback((event?: ReactPointerEvent<HTMLDivElement>) => {
    if (event) {
      activePointersRef.current.delete(event.pointerId)
      if (activePointersRef.current.size < 2) pinchStartRef.current = null
    }
    if (event && pointerIdRef.current === event.pointerId) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // The pointer may already have been released by the browser.
      }
    }
    pointerIdRef.current = null
    setIsPanning(false)
  }, [])

  const handleLostPointerCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)
    if (activePointersRef.current.size < 2) pinchStartRef.current = null
    pointerIdRef.current = null
    setIsPanning(false)
  }, [])

  const handleBackdropClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== stageRef.current || didPanRef.current) return
    setOpen(false)
  }, [])

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault()
        applyZoom(zoomRef.current + ZOOM_STEP)
        return
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault()
        applyZoom(zoomRef.current - ZOOM_STEP)
        return
      }
      if (event.key === "0") {
        event.preventDefault()
        reset()
        return
      }
      if (event.key === "ArrowLeft" && canPrevious) {
        event.preventDefault()
        onPrevious?.()
        return
      }
      if (event.key === "ArrowRight" && canNext) {
        event.preventDefault()
        onNext?.()
      }
    },
    [applyZoom, canNext, canPrevious, onNext, onPrevious, reset],
  )

  const cursorClass = zoom <= MIN_ZOOM
    ? "cursor-zoom-in"
    : isPanning
      ? "cursor-grabbing"
      : "cursor-grab"

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className="!fixed !inset-0 !left-0 !top-0 !z-[60] !m-0 !flex !h-[100dvh] !w-screen !max-w-none !translate-x-0 !translate-y-0 !gap-0 !rounded-none !border-0 !bg-transparent !p-0 !shadow-none"
        onOpenAutoFocus={(event) => event.preventDefault()}
        hideDefaultClose
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">
          {title}. Use the mouse wheel, pinch, or plus and minus to zoom. Drag when zoomed in, and use the arrow keys to browse images.
        </DialogDescription>
        <div
          ref={viewportRef}
          tabIndex={0}
          role="application"
          aria-label={`${title}. Use the mouse wheel, pinch, or plus and minus to zoom. Drag when zoomed in.`}
          className={cn("relative flex h-full w-full touch-none select-none overflow-hidden bg-black/95 outline-none", cursorClass)}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onLostPointerCapture={handleLostPointerCapture}
          onDragStart={(event) => event.preventDefault()}
          onDoubleClick={() => applyZoom(zoomRef.current > MIN_ZOOM ? MIN_ZOOM : 2)}
        >
          <div
            ref={stageRef}
            onClick={handleBackdropClick}
            className="relative flex h-full w-full items-center justify-center overflow-hidden"
          >
            <div
              ref={contentRef}
              className="w-fit shrink-0"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: "center center",
                transition: isPanning ? "none" : "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {children}
            </div>
          </div>

          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 via-black/25 to-transparent px-4 pb-12 pt-4 sm:px-6">
            <div className="min-w-0 max-w-[45%] text-white">
              <p className="truncate text-sm font-medium">{title}</p>
              {counter && <p className="mt-0.5 text-xs text-white/65">{counter}</p>}
            </div>
            <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
              {canPrevious && (
                <button
                  type="button"
                  onClick={onPrevious}
                  className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80 disabled:opacity-35"
                  title="Previous image"
                  aria-label="Previous image"
                >
                  <ChevronLeft className="size-5" />
                </button>
              )}
              {canNext && (
                <button
                  type="button"
                  onClick={onNext}
                  className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80 disabled:opacity-35"
                  title="Next image"
                  aria-label="Next image"
                >
                  <ChevronRight className="size-5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => applyZoom(zoomRef.current - ZOOM_STEP * 2)}
                className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => applyZoom(zoomRef.current + ZOOM_STEP * 2)}
                className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <Plus className="size-4" />
              </button>
              <button
                type="button"
                onClick={reset}
                className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80"
                title="Reset zoom"
                aria-label="Reset zoom"
              >
                <RotateCcw className="size-4" />
              </button>
              {toolbar}
              <DialogClose
                className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/80"
                aria-label="Close viewer"
              >
                <X className="size-4" />
              </DialogClose>
            </div>
          </div>

          {zoom > MIN_ZOOM && (
            <div className="pointer-events-none absolute bottom-4 left-4 z-10 rounded-full bg-black/55 px-2.5 py-1 text-xs tabular-nums text-white/80 backdrop-blur sm:left-6">
              {Math.round(zoom * 100)}%
            </div>
          )}
          {counter && (canPrevious || canNext) && (
            <div className="pointer-events-none absolute bottom-4 right-4 z-10 flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-xs text-white/75 backdrop-blur sm:right-6">
              <ChevronDown className="size-3 rotate-90" aria-hidden="true" />
              <span>Use ← → to browse</span>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default LightboxViewer
