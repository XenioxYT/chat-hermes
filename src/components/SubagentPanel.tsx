import { useState, useMemo, useRef, useEffect } from "react"
import { AnimatePresence, motion } from "framer-motion"
import {
  ChevronDown,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
  Wrench,
  Terminal,
  GitBranch,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { SubagentRun, SubagentTimelineEntry } from "../api/client"
import MarkdownRenderer from "./LazyMarkdownRenderer"

interface SubagentPanelProps {
  subagents: SubagentRun[]
  streaming: boolean
  onClose?: () => void
  className?: string
}

function statusConfig(status: string) {
  switch (status) {
    case "completed":
      return { icon: CheckCircle2, color: "text-emerald-500", label: "Completed" }
    case "failed":
      return { icon: AlertCircle, color: "text-destructive", label: "Failed" }
    case "interrupted":
      return { icon: AlertCircle, color: "text-amber-500", label: "Interrupted" }
    case "running":
      return { icon: Loader2, color: "text-primary", label: "Running", spin: true }
    default:
      return { icon: Clock, color: "text-muted-foreground", label: "Queued" }
  }
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return ""
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m}m ${s}s`
}

/**
 * Truncate a tool args string to a reasonable preview length.
 */
function truncateToolArgs(args: string | undefined, maxLen = 80): string {
  if (!args) return ""
  const single = args.replace(/\s+/g, " ").trim()
  if (single.length <= maxLen) return single
  return single.slice(0, maxLen) + "..."
}

/**
 * Extract tool entries from the timeline (in order).
 */
function toolEntries(timeline: SubagentTimelineEntry[]): SubagentTimelineEntry[] {
  return timeline.filter((t) => t.kind === "tool")
}

function CollapsibleSection({
  title,
  icon: Icon,
  defaultOpen = false,
  children,
  badge,
}: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  defaultOpen?: boolean
  children: React.ReactNode
  badge?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="rounded-lg border border-border/40 bg-card/20">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="flex-1">{title}</span>
        {badge && (
          <span className="text-[10px] font-mono text-muted-foreground/60">{badge}</span>
        )}
        <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", open ? "rotate-0" : "-rotate-90")} />
      </button>
      {open && (
        <div className="border-t border-border/30 px-3 py-2">
          {children}
        </div>
      )}
    </div>
  )
}

function SubagentTab({
  run,
  streaming,
}: {
  run: SubagentRun
  streaming: boolean
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)

  // Auto-scroll
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const handler = () => {
      isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
    }
    el.addEventListener("scroll", handler, { passive: true })
    return () => el.removeEventListener("scroll", handler)
  }, [])

  useEffect(() => {
    if (streaming && scrollRef.current && isNearBottomRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [run.timeline, run.output, streaming])

  const cfg = statusConfig(run.status)
  const StatusIcon = cfg.icon
  const activeTool = useMemo(() => {
    const tools = toolEntries(run.timeline)
    return tools.length > 0 ? tools[tools.length - 1] : null
  }, [run.timeline])

  const tools = useMemo(() => toolEntries(run.timeline), [run.timeline])

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2">
        <StatusIcon className={cn("size-4 shrink-0", cfg.color, cfg.spin && "animate-spin")} />
        <span className="text-sm font-medium text-foreground">{run.goal || `Task ${run.task_index + 1}`}</span>
        {run.model && (
          <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground/60 border-border/30 px-1.5 py-0">
            {run.model}
          </Badge>
        )
        }
      </div>

      {/* Status + duration */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className={cn("font-medium", cfg.color)}>{cfg.label}</span>
        {run.duration_seconds != null && (
          <span className="flex items-center gap-1">
            <Clock className="size-3" />
            {formatDuration(run.duration_seconds)}
          </span>
        )}
        {run.token_usage && (run.token_usage.input_tokens > 0 || run.token_usage.output_tokens > 0) && (
          <span className="tabular-nums">
            {run.token_usage.input_tokens || 0} in · {run.token_usage.output_tokens || 0} out
          </span>
        )}
      </div>

      {/* Active tool indicator while streaming */}
      {streaming && activeTool && (
        <div className="flex items-center gap-1.5 text-xs text-primary/70">
          <Wrench className="size-3" />
          <span className="truncate">
            {activeTool.tool || "tool"}
            {activeTool.text ? `: ${truncateToolArgs(activeTool.text, 60)}` : ""}
          </span>
        </div>
      )}

      {/* Collapsible: Tools Used */}
      {tools.length > 0 && (
        <CollapsibleSection
          title="Tools Used"
          icon={Wrench}
          defaultOpen={false}
          badge={`${tools.length}`}
        >
          <div className="flex flex-col gap-1.5">
            {tools.map((t, i) => (
              <div key={i} className="flex items-start gap-2 text-xs">
                <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary">
                  {t.tool || "tool"}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {truncateToolArgs(t.text, 100)}
                </span>
              </div>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {/* Output — full, collapsible, markdown rendered */}
      {run.output && (
        <CollapsibleSection title="Output" icon={Terminal} defaultOpen={false}>
          <div
            ref={scrollRef}
            className="max-h-[50vh] overflow-y-auto overscroll-contain text-xs leading-5 text-foreground/80"
          >
            <MarkdownRenderer content={run.output} />
          </div>
        </CollapsibleSection>
      )}
    </div>
  )
}

export default function SubagentPanel({
  subagents,
  streaming,
  onClose,
  className,
}: SubagentPanelProps) {
  const [activeTab, setActiveTab] = useState(0)
  // Collapse the entire panel by default — user must opt in to see details.
  const [panelOpen, setPanelOpen] = useState(false)

  // Snap to latest tab when new subagents arrive
  useEffect(() => {
    if (subagents.length > 0 && activeTab >= subagents.length) {
      setActiveTab(subagents.length - 1)
    }
  }, [subagents.length, activeTab])

  if (subagents.length === 0) return null

  const activeRun = subagents[Math.min(activeTab, subagents.length - 1)]
  const activeCount = subagents.filter((s) => s.status === "running").length
  const completedCount = subagents.filter((s) => s.status === "completed").length
  const failedCount = subagents.filter((s) => s.status === "failed" || s.status === "interrupted").length

  return (
    <div
      className={cn(
        "glass rounded-xl overflow-hidden border border-border/40 backdrop-blur-xl",
        className,
      )}
    >
      {/* Collapsible header bar — always visible, collapsed by default */}
      <button
        type="button"
        onClick={() => setPanelOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-white/5 active:bg-white/[0.07]"
      >
        <GitBranch className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-xs font-medium text-foreground/80">
          Subagents
        </span>
        <Badge
          variant="secondary"
          className="h-5 min-w-5 rounded-full px-1.5 text-[10px] font-semibold tabular-nums"
        >
          {streaming && activeCount > 0
            ? `${activeCount} active`
            : `${completedCount} done`}
        </Badge>
        {failedCount > 0 && (
          <span className="text-[10px] text-destructive/60">· {failedCount} failed</span>
        )}
        {/* Tab pills (visible even when collapsed) */}
        {subagents.length > 1 && (
          <div className="flex items-center gap-1">
            {subagents.slice(0, 5).map((sa, idx) => {
              const cfg = statusConfig(sa.status)
              const TabIcon = cfg.icon
              return (
                <div
                  key={sa.subagent_id}
                  className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5"
                  title={sa.goal || `Task ${sa.task_index + 1}`}
                >
                  <TabIcon className={cn("size-3", cfg.color, cfg.spin && "animate-spin")} />
                </div>
              )
            })}
          </div>
        )}
        <div className="ml-auto flex items-center">
          <motion.div
            animate={{ rotate: panelOpen ? 180 : 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 20 }}
          >
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </motion.div>
        </div>
      </button>

      {/* Expandable content */}
      <AnimatePresence initial={false}>
        {panelOpen && (
          <motion.div
            key="subagent-content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="border-t border-border/30 px-3 py-3">
              {/* Tabs */}
              {subagents.length > 1 && (
                <div className="mb-3 flex gap-1 overflow-x-auto">
                  {subagents.map((sa, idx) => {
                    const cfg = statusConfig(sa.status)
                    const TabIcon = cfg.icon
                    return (
                      <button
                        key={sa.subagent_id}
                        onClick={() => setActiveTab(idx)}
                        className={cn(
                          "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                          idx === activeTab
                            ? "bg-card text-foreground border border-border/50"
                            : "text-muted-foreground hover:bg-accent/50",
                        )}
                      >
                        <TabIcon className={cn("size-3", cfg.color, cfg.spin && "animate-spin")} />
                        <span className="truncate max-w-[120px]">
                          {sa.goal || `Task ${sa.task_index + 1}`}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Tab content */}
              {activeRun && (
                <SubagentTab run={activeRun} streaming={streaming} />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}