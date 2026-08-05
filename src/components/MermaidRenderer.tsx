import { memo, useEffect, useId, useState } from "react"
import { AlertTriangle, Check, Copy } from "lucide-react"
import { Button } from "@/components/ui/button"

interface MermaidRendererProps {
  code: string
}

/**
 * MermaidRenderer — renders ```mermaid / ```flowchart / ```diagram fenced
 * blocks as SVG diagrams.
 *
 * Styling deliberately matches ChartWidget (rounded card, same border/bg/
 * shadow, my-3 spacing) so diagrams and charts read as one family of
 * in-line renderers, rather than a header-laden box. The copy button is a
 * small corner affordance instead of a header row. While mermaid is parsing
 * (or re-parsing on streamed updates), a "Rendering diagram…" placeholder
 * stands in so partial DSL never flashes as raw text.
 */
function MermaidRenderer({ code }: MermaidRendererProps) {
  const reactId = useId()
  const renderId = `mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const [svg, setSvg] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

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
        return mermaid.render(renderId, code)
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
  }, [code, renderId])

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="group relative my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      {!error && !loading && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={handleCopy}
          title="Copy diagram source"
          className="absolute right-2 top-2 text-muted-foreground opacity-70 transition-opacity hover:opacity-100"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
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
