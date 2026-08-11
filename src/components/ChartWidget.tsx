/**
 * ChartWidget — renders ```chart fenced blocks as Recharts charts.
 *
 * Display-only: no click actions, no round-trip. The widget is a snapshot
 * of data at message time, so it stays truthful in history. Hover tooltips
 * come free from Recharts.
 *
 * Styling follows the SPA's chart conventions (see ui-design-conventions):
 * activeBar={false}, explicit numeric heights, very low-opacity grid,
 * theme-accent primary colour resolved from CSS variables.
 *
 * Label strategy: category labels are angled (-35°) when there are many
 * points or any long label, so every label renders instead of being dropped
 * (interval={0}) or aggressively truncated. Donuts get a percentage +
 * value legend and the total in the ring centre. Multi-series charts
 * (bar/line/area) get a colour-coded legend under the plot.
 */
import { memo, useMemo } from "react"
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts"
import type { ChartSpec } from "@/lib/chartSpec"

/** Resolve a CSS variable to its computed value (SVG attributes need real colours). */
function cssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

const DONUT_PALETTE = ["#22d3ee", "#a78bfa", "#f472b6", "#34d399", "#fbbf24"]

function truncateLabel(label: string, max = 14): string {
  return label.length > max ? `${label.slice(0, max - 1)}…` : label
}

const ChartWidget = memo(function ChartWidget({ spec }: { spec: ChartSpec }) {
  const { type, title, unit } = spec
  const multi = !!spec.series && spec.series.length > 0

  // Single series → [{ label, value }]; multi series → [{ label, [seriesName]: v, ... }]
  const data = useMemo(() => {
    if (multi) {
      return spec.labels.map((label, i) => {
        const row: Record<string, string | number> = { label }
        for (const s of spec.series!) row[s.name] = s.values[i]
        return row
      })
    }
    return spec.labels.map((label, i) => ({ label, value: spec.values![i] }))
  }, [spec.labels, spec.values, spec.series, multi])

  const total = useMemo(() => {
    if (multi) return spec.series!.reduce((sum, s) => sum + s.values.reduce((a, b) => a + b, 0), 0)
    return (spec.values ?? []).reduce((a, b) => a + b, 0)
  }, [spec.series, spec.values, multi])

  const colors = useMemo(
    () => ({
      primary: cssVar("--primary", "#22c55e"),
      tick: cssVar("--muted-foreground", "#94a3b8"),
      card: cssVar("--card", "#1f2937"),
      border: cssVar("--border", "#374151"),
      foreground: cssVar("--foreground", "#f3f4f6"),
      grid: "rgba(148,163,184,0.08)",
    }),
    [],
  )

  // Format numbers for display: max 2 decimals + thousands grouping. Raw
  // String(v) leaks float noise (350.78+50.15+... === 444.61999999999995)
  // which overflows the donut centre and overlaps the ring.
  const fmt = (v: number) => {
    const s = v.toLocaleString("en-GB", { maximumFractionDigits: 2 })
    return unit ? `${s} ${unit}` : s
  }

  const tooltipStyle = {
    backgroundColor: colors.card,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    fontSize: 12,
    color: colors.foreground,
  }

  // Series colour: first series is the theme primary, the rest cycle the palette.
  const seriesColor = (i: number) => (i === 0 ? colors.primary : DONUT_PALETTE[(i - 1) % DONUT_PALETTE.length])

  // Category-axis readability: with >=5 points or any long label, angle the
  // labels so every one renders instead of being dropped or truncated hard.
  const manyPoints = data.length >= 5
  const longLabels = data.some((d) => d.label.length > 10)
  const angled = type !== "donut" && (manyPoints || longLabels)
  const axisTick = { fill: colors.tick, fontSize: angled ? 10.5 : 11 }
  const categoryProps = {
    tick: axisTick,
    tickFormatter: (l: string) => truncateLabel(l, angled ? 20 : 14),
    axisLine: false,
    tickLine: false,
    interval: 0,
    ...(angled ? { angle: -35, textAnchor: "end" as const, height: 48 } : { height: 30 }),
  }

  // Value labels on top of bars only when there's room (single series, few points).
  const showBarValues = type === "bar" && !multi && data.length <= 6

  // Angled labels extend left of their tick — give the plot area breathing
  // room so the first category's label isn't clipped at the chart edge.
  const chartMargin = {
    top: type === "bar" && showBarValues ? 18 : 4,
    right: 8,
    bottom: 0,
    left: angled ? 40 : 0,
  }

  const height = type === "donut" ? 200 : 220

  // Shared axes + tooltip for the cartesian chart types.
  const grid = <CartesianGrid stroke={colors.grid} vertical={false} />
  const xAxis = <XAxis dataKey="label" {...categoryProps} />
  const yAxis = (
    <YAxis
      tick={axisTick}
      tickFormatter={(v: number) => fmt(v)}
      axisLine={false}
      tickLine={false}
      width={56}
    />
  )

  let plot: React.ReactNode
  if (type === "bar") {
    plot = (
      <BarChart data={data} margin={chartMargin}>
        {grid}
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ fill: "rgba(148,163,184,0.06)" }} contentStyle={tooltipStyle} formatter={(v, name) => [fmt(Number(v)), multi ? String(name) : unit || "value"]} />
        {multi
          ? spec.series!.map((s, i) => (
              <Bar
                key={s.name}
                dataKey={s.name}
                stackId={spec.stacked ? "stack" : undefined}
                fill={seriesColor(i)}
                activeBar={false}
                radius={spec.stacked ? (i === spec.series!.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]) : [4, 4, 0, 0]}
                maxBarSize={28}
              />
            ))
          : (
              <Bar
                dataKey="value"
                fill={colors.primary}
                activeBar={false}
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
                label={
                  showBarValues
                    ? {
                        position: "top",
                        fontSize: 10,
                        fill: colors.tick,
                        formatter: (v: number | string) => fmt(Number(v)),
                      }
                    : undefined
                }
              />
            )}
      </BarChart>
    )
  } else if (type === "line") {
    plot = (
      <LineChart data={data} margin={chartMargin}>
        {grid}
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ stroke: colors.tick, strokeDasharray: "4 4" }} contentStyle={tooltipStyle} formatter={(v, name) => [fmt(Number(v)), multi ? String(name) : unit || "value"]} />
        {multi
          ? spec.series!.map((s, i) => (
              <Line
                key={s.name}
                type="monotone"
                dataKey={s.name}
                stroke={seriesColor(i)}
                strokeWidth={2}
                dot={{ r: 3, fill: seriesColor(i), strokeWidth: 0 }}
                activeDot={{ r: 5 }}
              />
            ))
          : (
              <Line type="monotone" dataKey="value" stroke={colors.primary} strokeWidth={2} dot={{ r: 3, fill: colors.primary, strokeWidth: 0 }} activeDot={{ r: 5 }} />
            )}
      </LineChart>
    )
  } else if (type === "area") {
    plot = (
      <AreaChart data={data} margin={chartMargin}>
        {grid}
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ stroke: colors.tick, strokeDasharray: "4 4" }} contentStyle={tooltipStyle} formatter={(v, name) => [fmt(Number(v)), multi ? String(name) : unit || "value"]} />
        {multi
          ? spec.series!.map((s, i) => (
              <Area
                key={s.name}
                type="monotone"
                dataKey={s.name}
                stroke={seriesColor(i)}
                strokeWidth={2}
                fill={seriesColor(i)}
                fillOpacity={0.15}
                dot={{ r: 2, fill: seriesColor(i), strokeWidth: 0 }}
                activeDot={{ r: 5 }}
              />
            ))
          : (
              <Area
                type="monotone"
                dataKey="value"
                stroke={colors.primary}
                strokeWidth={2}
                fill={colors.primary}
                fillOpacity={0.15}
                dot={{ r: 2, fill: colors.primary, strokeWidth: 0 }}
                activeDot={{ r: 5 }}
              />
            )}
      </AreaChart>
    )
  } else {
    // donut — single series only (spec validation enforces this)
    plot = (
      <PieChart>
        <Pie
          data={data}
          dataKey="value"
          nameKey="label"
          innerRadius="55%"
          outerRadius="82%"
          paddingAngle={2}
          strokeWidth={0}
        >
          {data.map((_, i) => (
            <Cell key={i} fill={seriesColor(i)} />
          ))}
        </Pie>
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dominantBaseline="central"
          fill={colors.foreground}
          style={{ fontSize: fmt(total).length > 12 ? 12 : 16, fontWeight: 600 }}
        >
          {fmt(total)}
        </text>
        <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmt(Number(v))} />
      </PieChart>
    )
  }

  return (
    <div className="my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      {title && <p className="mb-3 text-sm font-medium text-foreground">{title}</p>}
      <div className="min-h-[200px]">
        <ResponsiveContainer width="100%" height={height}>
          {plot}
        </ResponsiveContainer>
      </div>
      {/* Legend: donuts show every slice; multi-series charts show every series. */}
      {((type === "donut" && !multi) || multi) && (
        <ul className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {type === "donut" && !multi
            ? data.map((d, i) => {
                const val = Number(d.value)
                const pct = total > 0 ? (val / total) * 100 : 0
                return (
                  <li key={i} className="flex min-w-0 items-center gap-2 text-xs text-foreground/90">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: seriesColor(i) }} />
                    <span className="truncate" title={String(d.label)}>
                      {String(d.label)}
                    </span>
                    <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
                      {Math.round(pct)}% · {fmt(val)}
                    </span>
                  </li>
                )
              })
            : spec.series!.map((s, i) => {
                const sum = s.values.reduce((a, b) => a + b, 0)
                return (
                  <li key={s.name} className="flex min-w-0 items-center gap-2 text-xs text-foreground/90">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: seriesColor(i) }} />
                    <span className="truncate" title={s.name}>
                      {s.name}
                    </span>
                    <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{fmt(sum)}</span>
                  </li>
                )
              })}
        </ul>
      )}
    </div>
  )
})

export default ChartWidget
