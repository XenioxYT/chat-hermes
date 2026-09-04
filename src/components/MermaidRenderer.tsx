import { memo, useCallback, useEffect, useId, useState } from "react"
import { AlertTriangle, Check, Copy, Maximize2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import LightboxViewer from "./LightboxViewer"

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
 * fullscreen viewer uses the shared LightboxViewer (same zoom/pan lightbox
 * as the image viewer): drag to pan (when zoomed in), wheel / double-click
 * to zoom, click the backdrop or press Escape to dismiss.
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

  const controlsVisible = !error && !loading

  // Mermaid pins an inline `style="max-width: <viewBox width>px"` on the SVG.
  // Replace that thumbnail cap with a responsive limit for the fullscreen copy.
  const viewerSvg = svg.replace(/max-width:\s*[\d.]+px/g, "max-width: 100%")

  return (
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
          <LightboxViewer
            title="Diagram viewer"
            trigger={
              <Button
                variant="ghost"
                size="icon-sm"
                title="Fullscreen"
                className="text-muted-foreground opacity-70 transition-opacity hover:opacity-100"
              >
                <Maximize2 className="size-4" />
              </Button>
            }
            toolbar={
              <button
                type="button"
                onClick={handleCopy}
                className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
                title="Copy diagram source"
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </button>
            }
          >
            <div className="flex h-[calc(100dvh-5rem)] w-[calc(100vw-2rem)] max-h-[90dvh] max-w-[94vw] min-h-0 min-w-0 items-center justify-center overflow-auto p-4">
              <div
                className="flex h-full w-full min-h-0 min-w-0 max-h-full max-w-full items-center justify-center [&_svg]:block [&_svg]:h-auto [&_svg]:max-h-full [&_svg]:w-full [&_svg]:max-w-full"
                dangerouslySetInnerHTML={{ __html: viewerSvg }}
              />
            </div>
          </LightboxViewer>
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
  )
}

export default memo(MermaidRenderer)
