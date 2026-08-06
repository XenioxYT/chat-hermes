/**
 * CollapsibleSection — a card with a clickable header (title + optional
 * description) that toggles an expandable body. Used by the ```section
 * fence so the agent can bundle long content behind a one-line summary,
 * collapsed by default.
 *
 * Matches the SPA card aesthetic: rounded-xl, border-border/70, bg-card,
 * subtle shadow — same family as ChartWidget / MermaidRenderer.
 *
 * Opening/closing animates with the same CSS grid-template-rows transition
 * used by the reasoning disclosure: the wrapper toggles grid-rows-[0fr] ↔
 * [1fr] with an inner min-h-0 overflow-hidden, so height animates smoothly
 * without measuring. Content rendering is deferred until first open and
 * kept alive 300ms after close so the collapse animation has something to
 * shrink.
 */
import { useState, useEffect, useTransition, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

interface CollapsibleSectionProps {
  title: string
  description?: string
  defaultOpen?: boolean
  children?: ReactNode
}

export default function CollapsibleSection({
  title,
  description,
  defaultOpen = false,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [isPending, startTransition] = useTransition()
  const [renderContent, setRenderContent] = useState(defaultOpen)

  // Opening: defer the body's markdown render to a transition so the CSS
  // grid animation starts immediately without blocking the main thread.
  // Closing: keep content alive for the 300ms grid animation, then clear
  // it so collapsed sections don't pay render cost.
  useEffect(() => {
    if (open) {
      startTransition(() => setRenderContent(true))
      return
    }
    const timer = setTimeout(() => setRenderContent(false), 300)
    return () => clearTimeout(timer)
  }, [open])

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
            open ? "rotate-90" : "",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{title}</span>
          {description && (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{description}</span>
          )}
        </span>
      </button>
      <div
        className={cn(
          "grid transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {renderContent && (
            <div className="border-t border-border/60 px-4 py-3">{children}</div>
          )}
        </div>
      </div>
    </div>
  )
}
