/**
 * ChartWidget — renders ```chart fenced blocks as readable Recharts charts.
 *
 * Layout is intentionally opinionated: long categorical data becomes a
 * horizontal bar chart, line/area labels are thinned rather than angled into
 * each other, and all colours come from the live semantic chart tokens.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { ChartSpec } from "@/lib/chartSpec"

interface ChartColors {
  primary: string
  palette: string[]
  tick: string
  card: string
  border: string
  foreground: string
  muted: string
}

const FALLBACK_COLORS = ["#22c55e", "#38bdf8", "#a78bfa", "#f472b6", "#f59e0b"]

function cssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function parseCssNumber(token: string, percentageScale = 1): number | null {
  if (token.endsWith("%")) {
    const value = Number.parseFloat(token.slice(0, -1))
    return Number.isFinite(value) ? (value / 100) * percentageScale : null
  }
  const value = Number.parseFloat(token)
  return Number.isFinite(value) ? value : null
}

/**
 * Recharts writes colours to SVG presentation attributes. Chromium supports
 * OKLCH in ordinary CSS but older SVG attribute parsing can leave an OKLCH
 * fill/stroke invisible. Convert the design-system OKLCH tokens to sRGB before
 * passing them to Recharts, while leaving other valid CSS colour formats alone.
 */
function normaliseSvgColor(value: string, fallback: string): string {
  const match = value.match(/^oklch\((.*)\)$/i)
  if (!match) return value

  const [channels, alphaToken] = match[1].split("/").map((part) => part.trim())
  const parts = channels.split(/[\s,]+/).filter(Boolean)
  if (parts.length < 3) return fallback

  const lightness = parseCssNumber(parts[0])
  const chroma = parseCssNumber(parts[1], 0.4)
  const hue = Number.parseFloat(parts[2].replace(/deg$/i, ""))
  const alpha = alphaToken ? parseCssNumber(alphaToken) : 1
  if (lightness === null || chroma === null || !Number.isFinite(hue) || alpha === null) return fallback

  const radians = (hue * Math.PI) / 180
  const a = chroma * Math.cos(radians)
  const b = chroma * Math.sin(radians)
  const l = Math.pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
  const m = Math.pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
  const s = Math.pow(lightness - 0.0894841775 * a - 1.291485548 * b, 3)
  const linearToSrgb = (channel: number) => {
    const clipped = Math.max(0, Math.min(1, channel))
    return clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * Math.pow(clipped, 1 / 2.4) - 0.055
  }
  const red = linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
  const green = linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
  const blue = linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  const opacity = Math.max(0, Math.min(1, alpha))
  const channelsRgb = [red, green, blue].map((channel) => Math.round(channel * 255)).join(", ")
  return opacity < 1 ? `rgba(${channelsRgb}, ${opacity})` : `rgb(${channelsRgb})`
}

function themedSvgColor(name: string, fallback: string): string {
  return normaliseSvgColor(cssVar(name, fallback), fallback)
}

function readColors(): ChartColors {
  const palette = [1, 2, 3, 4, 5].map((index) => themedSvgColor(`--chart-${index}`, FALLBACK_COLORS[index - 1]))
  return {
    primary: palette[0],
    palette,
    tick: themedSvgColor("--muted-foreground", "#94a3b8"),
    card: themedSvgColor("--card", "#1f2937"),
    border: themedSvgColor("--border", "#374151"),
    foreground: themedSvgColor("--foreground", "#f3f4f6"),
    muted: themedSvgColor("--muted", "#263238"),
  }
}

function useChartColors(): ChartColors {
  const [colors, setColors] = useState<ChartColors>(() => readColors())

  useEffect(() => {
    const update = () => setColors(readColors())
    update()
    if (typeof MutationObserver === "undefined") return
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] })
    return () => observer.disconnect()
  }, [])

  return colors
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-GB", { maximumFractionDigits: 2 })
}

function truncateLabel(label: string, max: number): string {
  return label.length > max ? `${label.slice(0, max - 1)}…` : label
}

interface TooltipEntry {
  name?: string | number
  value?: string | number
  color?: string
  dataKey?: string | number
}

function ChartTooltip({
  active,
  payload,
  label,
  unit,
  multi,
  colors,
}: {
  active?: boolean
  payload?: TooltipEntry[]
  label?: string | number
  unit?: string
  multi: boolean
  colors: ChartColors
}) {
  if (!active || !payload?.length) return null
  return (
    <div
      className="min-w-[9rem] rounded-lg border px-3 py-2 shadow-lg"
      style={{ backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }}
    >
      <p className="mb-1.5 truncate text-xs font-medium" title={String(label ?? "")}>
        {label}
      </p>
      <div className="space-y-1">
        {payload.map((entry, index) => {
          const numericValue = Number(entry.value)
          const name = multi ? String(entry.name ?? entry.dataKey ?? "Value") : unit || "Value"
          return (
            <div key={`${name}-${index}`} className="flex items-center justify-between gap-4 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color || colors.primary }} />
                <span className="truncate">{name}</span>
              </span>
              <span className="shrink-0 tabular-nums font-medium text-foreground">{formatNumber(numericValue)}{!multi && unit ? ` ${unit}` : ""}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const ChartWidget = ({ spec }: { spec: ChartSpec }) => {
  const colors = useChartColors()
  const { type, title, unit } = spec
  const multi = !!spec.series?.length

  const data = useMemo(() => {
    if (multi) {
      return spec.labels.map((label, index) => {
        const row: Record<string, string | number> = { label }
        for (const series of spec.series ?? []) row[series.name] = series.values[index]
        return row
      })
    }
    return spec.labels.map((label, index) => ({ label, value: spec.values?.[index] ?? 0 }))
  }, [multi, spec.labels, spec.series, spec.values])

  const total = useMemo(
    () => (spec.values ?? []).reduce((sum, value) => sum + value, 0),
    [spec.values],
  )

  const allValues = useMemo(
    () => multi ? (spec.series ?? []).flatMap((series) => series.values) : spec.values ?? [],
    [multi, spec.series, spec.values],
  )
  const valueAxisWidth = Math.min(92, Math.max(48, Math.max(...allValues.map((value) => formatNumber(value).length), 3) * 7 + 12))
  const longLabels = data.some((entry) => String(entry.label).length > 14)
  const horizontal = type === "bar" && (spec.orientation === "horizontal" || longLabels || data.length > 6)
  const chartHeight = type === "donut" ? 220 : horizontal ? Math.max(250, data.length * 34 + 42) : 240
  const showEveryXLabel = data.length > 8 ? Math.max(1, Math.ceil(data.length / 6) - 1) : 0
  const dot = data.length <= 8 ? { r: 3, strokeWidth: 0 } : false

  const formatValue = (value: number) => `${formatNumber(value)}${unit ? ` ${unit}` : ""}`
  const seriesColor = (index: number) => colors.palette[index % colors.palette.length]
  const tooltip = <ChartTooltip unit={unit} multi={multi} colors={colors} />
  const grid = <CartesianGrid stroke={colors.border} strokeOpacity={0.35} vertical={false} />
  const axisTick = { fill: colors.tick, fontSize: 11 }

  let plot: ReactNode
  if (type === "donut") {
    plot = (
      <PieChart>
        <Pie
          data={data}
          dataKey="value"
          nameKey="label"
          innerRadius="58%"
          outerRadius="80%"
          paddingAngle={2}
          strokeWidth={0}
        >
          {data.map((_, index) => <Cell key={index} fill={seriesColor(index)} />)}
        </Pie>
        <text x="50%" y="47%" textAnchor="middle" dominantBaseline="central" fill={colors.foreground} style={{ fontSize: formatValue(total).length > 13 ? 12 : 16, fontWeight: 600 }}>
          {formatValue(total)}
        </text>
        <text x="50%" y="58%" textAnchor="middle" dominantBaseline="central" fill={colors.tick} style={{ fontSize: 10 }}>
          total
        </text>
        <Tooltip content={tooltip} />
      </PieChart>
    )
  } else if (horizontal) {
    const bars = multi
      ? (spec.series ?? []).map((series, index) => (
          <Bar
            key={series.name}
            dataKey={series.name}
            stackId={spec.stacked ? "stack" : undefined}
            fill={seriesColor(index)}
            radius={spec.stacked && index < (spec.series?.length ?? 1) - 1 ? [0, 0, 0, 0] : [0, 4, 4, 0]}
            maxBarSize={24}
          />
        ))
      : <Bar dataKey="value" fill={colors.primary} radius={[0, 4, 4, 0]} maxBarSize={24} />
    plot = (
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 14, bottom: 24, left: 8 }} barCategoryGap="22%">
        {grid}
        <XAxis type="number" tick={axisTick} tickFormatter={(value: number) => formatNumber(Number(value))} axisLine={false} tickLine={false} width={valueAxisWidth} />
        <YAxis type="category" dataKey="label" width={Math.min(170, Math.max(92, Math.max(...data.map((entry) => String(entry.label).length), 8) * 6.5))} tick={axisTick} tickFormatter={(value: string) => truncateLabel(value, 24)} axisLine={false} tickLine={false} />
        <Tooltip content={tooltip} cursor={{ fill: colors.muted, opacity: 0.35 }} />
        {bars}
      </BarChart>
    )
  } else {
    const categoryAxis = (
      <XAxis
        dataKey="label"
        tick={axisTick}
        tickFormatter={(value: string) => truncateLabel(value, type === "bar" ? 14 : 12)}
        interval={type === "bar" ? 0 : showEveryXLabel}
        height={type === "bar" ? 30 : 34}
        tickMargin={6}
        axisLine={false}
        tickLine={false}
      />
    )
    const valueAxis = (
      <YAxis
        tick={axisTick}
        tickFormatter={(value: number) => formatNumber(Number(value))}
        axisLine={false}
        tickLine={false}
        width={valueAxisWidth}
      />
    )
    if (type === "bar") {
      plot = (
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} barCategoryGap="22%">
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip content={tooltip} cursor={{ fill: colors.muted, opacity: 0.35 }} />
          {multi
            ? (spec.series ?? []).map((series, index) => (
                <Bar
                  key={series.name}
                  dataKey={series.name}
                  stackId={spec.stacked ? "stack" : undefined}
                  fill={seriesColor(index)}
                  radius={spec.stacked && index < (spec.series?.length ?? 1) - 1 ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                  maxBarSize={28}
                />
              ))
            : <Bar dataKey="value" fill={colors.primary} radius={[4, 4, 0, 0]} maxBarSize={28} />}
        </BarChart>
      )
    } else if (type === "line") {
      plot = (
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip content={tooltip} cursor={{ stroke: colors.tick, strokeDasharray: "4 4" }} />
          {multi
            ? (spec.series ?? []).map((series, index) => <Line key={series.name} type="monotone" dataKey={series.name} stroke={seriesColor(index)} strokeWidth={2} dot={dot ? { ...dot, fill: seriesColor(index) } : false} activeDot={{ r: 5 }} />)
            : <Line type="monotone" dataKey="value" stroke={colors.primary} strokeWidth={2} dot={dot ? { ...dot, fill: colors.primary } : false} activeDot={{ r: 5 }} />}
        </LineChart>
      )
    } else {
      plot = (
        <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip content={tooltip} cursor={{ stroke: colors.tick, strokeDasharray: "4 4" }} />
          {multi
            ? (spec.series ?? []).map((series, index) => <Area key={series.name} type="monotone" dataKey={series.name} stroke={seriesColor(index)} strokeWidth={2} fill={seriesColor(index)} fillOpacity={0.14} dot={dot ? { ...dot, fill: seriesColor(index) } : false} activeDot={{ r: 5 }} />)
            : <Area type="monotone" dataKey="value" stroke={colors.primary} strokeWidth={2} fill={colors.primary} fillOpacity={0.14} dot={dot ? { ...dot, fill: colors.primary } : false} activeDot={{ r: 5 }} />}
        </AreaChart>
      )
    }
  }

  const legendItems = type === "donut"
    ? data.map((entry, index) => ({ name: String(entry.label), value: Number(entry.value), color: seriesColor(index) }))
    : multi
      ? (spec.series ?? []).map((series, index) => ({ name: series.name, value: series.values.reduce((sum, value) => sum + value, 0), color: seriesColor(index) }))
      : []
  const truncationNote = spec.truncated
    ? [
        spec.originalPointCount ? `Showing first ${spec.labels.length} of ${spec.originalPointCount} points` : `Showing ${spec.labels.length} points`,
        spec.originalSeriesCount ? `first ${Math.min(spec.originalSeriesCount, 6)} of ${spec.originalSeriesCount} series` : null,
      ].filter(Boolean).join(" and ") + "."
    : null

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      {title && <div className="border-b border-border/60 bg-muted/20 px-4 py-3 text-sm font-medium text-foreground">{title}</div>}
      <div className="px-3 pb-2 pt-3 sm:px-4">
        <div style={{ height: chartHeight, minHeight: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            {plot}
          </ResponsiveContainer>
        </div>
        {legendItems.length > 0 && (
          <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {legendItems.map((entry) => {
              const percentage = type === "donut" && total > 0 ? ` · ${Math.round((entry.value / total) * 100)}%` : ""
              return (
                <li key={entry.name} className="flex min-w-0 items-center gap-2 text-xs text-foreground/85">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                  <span className="min-w-0 truncate" title={entry.name}>{entry.name}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{formatValue(entry.value)}{percentage}</span>
                </li>
              )
            })}
          </ul>
        )}
        {truncationNote && <p className="mt-2 text-[11px] text-muted-foreground">{truncationNote}</p>}
      </div>
    </div>
  )
}

export default ChartWidget
