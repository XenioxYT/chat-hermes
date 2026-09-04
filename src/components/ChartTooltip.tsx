import type { ReactNode } from "react"

export interface ChartTooltipEntry {
  name?: string | number
  value?: string | number | null
  color?: string
  dataKey?: string | number
}

export interface ChartTooltipProps {
  active?: boolean
  payload?: Array<ChartTooltipEntry & { payload?: { label?: string | number; x?: number | string; y?: number | string } }>
  label?: string | number
  unit?: string
  /** Use each payload entry's name, rather than the chart unit, for the row label. */
  multi?: boolean
  /** Scatter mode renders the hovered point as "x, y" instead of a plain value. */
  scatter?: boolean
  fallbackColor?: string
  formatter?: (value: number, name?: string) => ReactNode
}

/**
 * Shared Recharts tooltip behaviour. A tooltip is an instrument, not a
 * transition: disabling animation makes it track the active mark immediately.
 * The wrapper remains pointer-transparent so it cannot interfere with hover.
 */
export const CHART_TOOLTIP_PROPS = {
  isAnimationActive: false,
  animationDuration: 0,
  offset: 6,
  wrapperStyle: { pointerEvents: "none", zIndex: 30 },
} as const

function formatNumber(value: number): string {
  return value.toLocaleString("en-GB", { maximumFractionDigits: 2 })
}

export function ChartTooltip({
  active,
  payload,
  label,
  unit,
  multi = true,
  scatter = false,
  fallbackColor = "var(--primary)",
  formatter,
}: ChartTooltipProps) {
  if (!active || !payload?.length) return null

  const entries = payload.filter((entry) => {
    const value = Number(entry.value)
    return entry.value !== null && entry.value !== undefined && Number.isFinite(value)
  })
  if (entries.length === 0) return null

  const payloadLabel = entries[0]?.payload?.label
  // Single scatter points are named; the numeric tooltip label is the x
  // coordinate, so prefer the point name as the heading.
  const displayLabel = scatter && !multi
    ? (payloadLabel ?? label)
    : (!multi && label === unit ? payloadLabel : (label ?? payloadLabel))
  const labelText = displayLabel === undefined || displayLabel === null ? "" : String(displayLabel)
  return (
    <div
      role="tooltip"
      className="glass glass-edge pointer-events-none w-max max-w-[18rem] rounded-lg px-2.5 py-1.5 text-xs shadow-lg"
    >
      {labelText && (
        <p className="mb-1 max-w-[16rem] truncate text-[11px] font-medium leading-4 text-foreground/80" title={labelText}>
          {labelText}
        </p>
      )}
      <div className="space-y-0.5">
        {entries.map((entry, index) => {
          const value = Number(entry.value)
          const name = multi ? String(entry.name ?? entry.dataKey ?? "Value") : unit || "Value"
          const colour = entry.color || fallbackColor
          const formattedValue = formatter
            ? formatter(value, name)
            : `${formatNumber(value)}${unit ? ` ${unit}` : ""}`
          const scatterValue = scatter && Number.isFinite(Number(entry.payload?.x))
            ? `${formatNumber(Number(entry.payload?.x))}, ${formatNumber(value)}${unit ? ` ${unit}` : ""}`
            : null
          if (!multi) {
            const text = scatterValue ?? formattedValue
            return (
              <div key={`${name}-${index}`} className="flex items-center justify-end gap-1.5 leading-4">
                <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: colour }} />
                <span className="shrink-0 tabular-nums font-medium text-foreground">{text}</span>
              </div>
            )
          }
          return (
            <div key={`${name}-${index}`} className="flex min-w-0 items-center justify-between gap-3 leading-4">
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: colour }} />
                <span className="max-w-[10rem] truncate" title={name}>{name}</span>
              </span>
              <span className="shrink-0 tabular-nums font-medium text-foreground">{scatterValue ?? formattedValue}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
