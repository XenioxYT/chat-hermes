import { useEffect, useRef } from "react"
import type { CSSProperties } from "react"
import { createAuroraRenderer } from "@/lib/aurora"
import type { AuroraMode } from "@/lib/aurora"
import { cn } from "@/lib/utils"

/**
 * AuroraLogo — a tile of the same animated light-rays effect used on the
 * message input (see .aurora-glow in index.css and lib/aurora.ts). This is
 * the web app's design language: a soft, glassy, accent-coloured glow
 * instead of a static icon.
 *
 * `variant="rays"` (default) draws parallel vertical rays; `variant="radial"`
 * draws a sunburst radiating from the centre. The container shape is fully
 * controlled by `className`, so the same component renders a square tile, a
 * circle, a thin horizon band, or a large ambient glow behind other content.
 *
 * The renderer sizes its canvas to the parent, shimmers rays in the current
 * accent colour, adapts live to theme/accent changes, and honours
 * prefers-reduced-motion (static frame). The renderer is destroyed when the
 * component unmounts, so mounting it inside AnimatePresence is safe.
 */
export default function AuroraLogo({
  variant = "rays",
  className,
  glowStyle,
  showCore = false,
  clip = true,
}: {
  variant?: AuroraMode
  className?: string
  /** Inline style for the glow layer — e.g. stronger blur or a mask for an
   *  ambient halo that fades into the page background. */
  glowStyle?: CSSProperties
  /** Render a small accent core dot at the centre (for radial sunbursts). */
  showCore?: boolean
  /**
   * Keep renderer effects inside the container by default. Ambient halos
   * deliberately opt out: a blurred, fully-masked circle must not be clipped
   * to the square canvas at fractional browser zoom levels.
   */
  clip?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!canvasRef.current) return
    const renderer = createAuroraRenderer(canvasRef.current, { mode: variant })
    renderer.start()
    return () => renderer.destroy()
  }, [variant])

  return (
    <div className={cn("relative", clip ? "overflow-hidden" : "overflow-visible", className)}>
      <div className="aurora-glow" style={glowStyle} aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>
      {showCore && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_10px_2px] shadow-primary/60"
        />
      )}
    </div>
  )
}
