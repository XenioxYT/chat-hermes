/**
 * CalloutBox — Jira-style info panels rendered from ```callout fences.
 *
 * Fence syntax (mirrors artifacts — type in the fence info string):
 *
 *   ```callout: warning
 *   This command is destructive!
 *   ```
 *
 * Supported types (with colour coding):
 *   note    → violet
 *   info    → blue
 *   warning → amber
 *   error   → red   (aliases: failed, fail, danger)
 *   passed  → green (aliases: success, ok)
 *
 * parseCalloutType returns null when the fence isn't a callout or the type
 * is unknown — the renderer then falls back to a plain code block.
 */
import type { ReactNode } from "react"
import { Lightbulb, Info, AlertTriangle, XCircle, CheckCircle2, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type CalloutType = "note" | "info" | "warning" | "error" | "passed"

const CALLOUT_STYLES: Record<
  CalloutType,
  { icon: LucideIcon; label: string; box: string; iconColor: string }
> = {
  note: {
    icon: Lightbulb,
    label: "Note",
    box: "border-violet-500/30 bg-violet-500/10",
    iconColor: "text-violet-400",
  },
  info: {
    icon: Info,
    label: "Info",
    box: "border-sky-500/30 bg-sky-500/10",
    iconColor: "text-sky-400",
  },
  warning: {
    icon: AlertTriangle,
    label: "Warning",
    box: "border-amber-500/30 bg-amber-500/10",
    iconColor: "text-amber-400",
  },
  error: {
    icon: XCircle,
    label: "Error",
    box: "border-red-500/30 bg-red-500/10",
    iconColor: "text-red-400",
  },
  passed: {
    icon: CheckCircle2,
    label: "Passed",
    box: "border-emerald-500/30 bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
}

const CALL_OUT_ALIASES: Record<string, CalloutType> = {
  note: "note",
  info: "info",
  tip: "info",
  warning: "warning",
  warn: "warning",
  error: "error",
  failed: "error",
  fail: "error",
  danger: "error",
  passed: "passed",
  success: "passed",
  ok: "passed",
  pass: "passed",
}

/**
 * Parse a ```callout fence. react-markdown truncates the code element's
 * className to the first whitespace-delimited token (e.g. `language-callout:`),
 * so the type is read from that token (trailing colons stripped) and the
 * remaining info string lands in the hast node's `data.meta`.
 */
export function parseCalloutType(className?: string, meta?: unknown): CalloutType | null {
  const token = String(className || "")
    .replace(/^language-/, "")
    .replace(/[:;\s]+$/, "")
    .trim()
    .toLowerCase()
  if (token !== "callout") return null
  const type = String(meta || "").trim().toLowerCase()
  // No type given → default to note; unknown type → null (code block)
  return type ? (CALL_OUT_ALIASES[type] ?? null) : "note"
}

export default function CalloutBox({ type, children }: { type: CalloutType; children: ReactNode }) {
  const style = CALLOUT_STYLES[type]
  const Icon = style.icon
  return (
    <div className={cn("my-3 flex items-start gap-2.5 rounded-xl border px-4 py-3", style.box)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", style.iconColor)} />
      <div className="min-w-0 flex-1">
        <span className={cn("mr-2 text-xs font-semibold uppercase tracking-wide", style.iconColor)}>
          {style.label}
        </span>
        <span className="text-sm whitespace-pre-wrap text-foreground/90">{children}</span>
      </div>
    </div>
  )
}
