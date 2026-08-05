/**
 * ProgressBar — renders ```progress fenced blocks as a labelled progress bar.
 *
 * Fence syntax (compact JSON, same style as charts):
 *
 *   ```progress
 *   {"label": "Storage migration", "value": 64, "unit": "%"}
 *   ```
 *
 * label  → required string shown next to the bar
 * value  → required number 0–100 (clamped)
 * unit   → optional string appended to the value (default "%")
 *
 * parseProgressSpec returns null for invalid JSON or a malformed shape — the
 * renderer then falls back to a plain code block.
 */
import { memo } from "react"

export interface ProgressSpec {
  label: string
  value: number
  unit?: string
}

export function parseProgressSpec(code: string): ProgressSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : null
    const value = Number(raw.value)
    if (!label || !Number.isFinite(value)) return null
    return {
      label,
      value: Math.max(0, Math.min(100, value)),
      unit: typeof raw.unit === "string" && raw.unit.trim() ? raw.unit.trim() : undefined,
    }
  } catch {
    return null
  }
}

const ProgressBar = memo(function ProgressBar({ spec }: { spec: ProgressSpec }) {
  const pct = Math.round(spec.value)
  return (
    <div className="my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="truncate text-sm font-medium text-foreground">{spec.label}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {pct}
          {spec.unit ?? "%"}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
})

export default ProgressBar
