/**
 * CollapsibleSection — a card with a clickable header (title + optional
 * description) that toggles the body. Used for:
 *   - H1 headings in messages (default open, so content stays visible)
 *   - ```section fences (default closed, agent-specified collapsible blocks)
 *
 * Matches the SPA card aesthetic: rounded-xl, border-border/70, bg-card,
 * subtle shadow — same family as ChartWidget / MermaidRenderer.
 */
import { useState, type ReactNode } from "react"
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

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <ChevronRight
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{title}</span>
          {description && (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{description}</span>
          )}
        </span>
      </button>
      {open && <div className="border-t border-border/60 px-4 py-3">{children}</div>}
    </div>
  )
}
