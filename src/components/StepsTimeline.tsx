import { Check, Circle, CircleAlert, CircleX, Clock3, ListChecks, LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import type { StepItem, StepStatus, StepsSpec } from "@/lib/stepsSpec"

type StepsTimelineMode = "steps" | "timeline"

const STATUS_STYLES: Record<StepStatus, { marker: string; text: string }> = {
  done: { marker: "border-primary bg-primary text-accent-text-foreground", text: "text-accent-text" },
  current: { marker: "border-primary/70 bg-primary/10 text-accent-text", text: "text-accent-text" },
  pending: { marker: "border-border bg-muted text-muted-foreground", text: "text-muted-foreground" },
  failed: { marker: "border-destructive/60 bg-destructive/10 text-destructive", text: "text-destructive" },
  blocked: { marker: "border-destructive/45 bg-destructive/10 text-destructive", text: "text-destructive" },
}

function StatusIcon({ item, index, mode }: { item: StepItem; index: number; mode: StepsTimelineMode }) {
  if (item.status === "done") return <Check className="size-3.5" />
  if (item.status === "current") return <LoaderCircle className="size-3.5 animate-spin" />
  if (item.status === "failed") return <CircleX className="size-3.5" />
  if (item.status === "blocked") return <CircleAlert className="size-3.5" />
  if (mode === "timeline") return <Clock3 className="size-3.5" />
  return <span className="text-[11px] font-semibold tabular-nums">{index + 1}</span>
}

function statusLabel(status: StepStatus): string {
  return status === "current" ? "in progress" : status
}

export default function StepsTimeline({ spec, mode }: { spec: StepsSpec; mode: StepsTimelineMode }) {
  const isTimeline = mode === "timeline"
  const Icon = isTimeline ? Clock3 : ListChecks

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      {(spec.title || spec.description) && (
        <div className="flex items-start gap-2.5 border-b border-border/60 bg-muted/20 px-4 py-3">
          <Icon className="mt-0.5 size-4 shrink-0 text-accent-text" />
          <div className="min-w-0">
            {spec.title && <p className="text-sm font-medium text-foreground">{spec.title}</p>}
            {spec.description && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{spec.description}</p>}
          </div>
        </div>
      )}
      <div className="px-4 py-4">
        {spec.items.map((item, index) => {
          const style = STATUS_STYLES[item.status]
          const isLast = index === spec.items.length - 1
          return (
            <div key={`${index}-${item.title}`} className="relative flex gap-3">
              {!isLast && <span className="absolute left-[0.6875rem] top-7 bottom-[-0.25rem] w-px bg-border/70" aria-hidden="true" />}
              <div className={cn("relative z-[1] flex size-[1.45rem] shrink-0 items-center justify-center rounded-full border", style.marker)}>
                <StatusIcon item={item} index={index} mode={mode} />
              </div>
              <div className={cn("min-w-0 flex-1", !isLast && "pb-4")}>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  {item.time && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{item.time}</span>}
                  <p className={cn("text-sm font-medium", item.status === "pending" ? "text-strong" : "text-foreground")}>{item.title}</p>
                  <span className={cn("text-[10px] font-medium uppercase tracking-wide", style.text)}>{statusLabel(item.status)}</span>
                </div>
                {item.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.description}</p>}
              </div>
            </div>
          )
        })}
        {spec.truncated && <p className="mt-3 pl-[2.2rem] text-[11px] text-muted-foreground">Showing the first 12 items.</p>}
      </div>
    </div>
  )
}
