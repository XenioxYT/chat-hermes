/**
 * ChartWidget — renders ```chart fenced blocks as readable Recharts charts.
 *
 * Layout is data-aware: long categorical data becomes a horizontal bar chart,
 * dense time series keep all points and thin only axis labels, and all colours
 * come from the live semantic chart tokens. Every chart can be opened in the
 * shared fullscreen viewer without changing the data being plotted.
 */
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Maximize2 } from "lucide-react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts"
import type { ChartSpec } from "@/lib/chartSpec"
import { CHART_TOOLTIP_PROPS, ChartTooltip } from "./ChartTooltip"
import LightboxViewer from "./LightboxViewer"

interface ChartColors {
  primary: string
  palette: string[]
  tick: string
  border: string
  foreground: string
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

/** Resolve a themed CSS colour to a concrete value Recharts/SVG can render (oklch-aware). */
export function themedSvgColor(name: string, fallback: string): string {
  return normaliseSvgColor(cssVar(name, fallback), fallback)
}

function readColors(): ChartColors {
  const palette = [1, 2, 3, 4, 5].map((index) => themedSvgColor(`--chart-${index}`, FALLBACK_COLORS[index - 1]))
  return {
    primary: palette[0],
    palette,
    tick: themedSvgColor("--muted-foreground", "#94a3b8"),
    border: themedSvgColor("--border", "#374151"),
    foreground: themedSvgColor("--foreground", "#f3f4f6"),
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

function isTemporalLabel(label: string): boolean {
  const value = label.trim()
  if (/^(?:\d{1,4})(?::\d{2})?(?:[/-]\d{1,4})?(?:[/-]\d{1,4})?(?:\s+\d{1,2}:\d{2})?\s*(?:am|pm)?$/i.test(value)) {
    return true
  }
  return /^(?:sun|mon|tue|wed|thu|fri|sat)(?:day)?(?:\s|$)/i.test(value)
}

function isTemporalSeries(labels: string[]): boolean {
  if (labels.length < 4) return false
  const matches = labels.filter(isTemporalLabel).length
  return matches >= Math.max(4, Math.ceil(labels.length * 0.6))
}

function chartLayout(
  type: ChartSpec["type"],
  horizontal: boolean,
  pointCount: number,
  fullscreen: boolean,
): { plotHeight: number; viewportHeight: number } {
  if (type === "donut" || type === "pie") {
    const height = fullscreen ? 520 : 240
    return { plotHeight: height, viewportHeight: height }
  }

  if (type === "radar") {
    const height = fullscreen ? 520 : 280
    return { plotHeight: height, viewportHeight: height }
  }

  if (horizontal) {
    const plotHeight = Math.max(250, pointCount * 34 + 42)
    const viewportHeight = Math.min(plotHeight, fullscreen ? 720 : 820)
    return { plotHeight, viewportHeight }
  }

  const height = fullscreen
    ? 560
    : pointCount >= 160
      ? 320
      : pointCount >= 64
        ? 300
        : pointCount >= 32
          ? 280
          : 250
  return { plotHeight: height, viewportHeight: height }
}

function axisInterval(pointCount: number, fullscreen: boolean): number {
  if (pointCount <= 12) return 0
  const targetLabels = fullscreen ? 14 : 9
  return Math.max(1, Math.ceil(pointCount / targetLabels) - 1)
}

function chartMinWidth(type: ChartSpec["type"], horizontal: boolean, pointCount: number): number | undefined {
  // A modest horizontal scroll area keeps very dense vertical bars usable while
  // leaving ordinary 24-hour charts fluid inside the message width.
  if ((type === "bar" || type === "histogram") && !horizontal && pointCount > 32) return Math.min(1800, pointCount * 28)
  return undefined
}

function MeasuredChartFrame({
  height,
  plotHeight,
  minWidth,
  children,
}: {
  height: number
  plotHeight: number
  minWidth?: number
  children: ReactNode
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [hasUsableSize, setHasUsableSize] = useState(false)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const update = () => {
      const rect = frame.getBoundingClientRect()
      const usable = rect.width > 0 && rect.height > 0
      setHasUsableSize((current) => current === usable ? current : usable)
    }
    update()
    if (typeof ResizeObserver === "undefined") {
      const retry = window.setTimeout(update, 0)
      return () => window.clearTimeout(retry)
    }
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  const overflowY = plotHeight > height ? "auto" : undefined
  return (
    <div
      ref={frameRef}
      className="w-full min-w-0"
      style={{ height, minHeight: 220, overflowX: minWidth ? "auto" : undefined, overflowY }}
    >
      {hasUsableSize ? (
        <div style={{ width: "100%", minWidth, height: plotHeight, minHeight: 220 }}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            {children}
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="h-full min-h-[220px] w-full animate-pulse rounded-lg bg-muted/20" aria-label="Preparing chart" />
      )}
    </div>
  )
}

const ChartWidgetContent = ({ spec, fullscreen = false }: { spec: ChartSpec; fullscreen?: boolean }) => {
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
  const temporalSeries = isTemporalSeries(spec.labels)
  const horizontal = (type === "bar" || type === "histogram") && (
    spec.orientation === "horizontal" ||
    (spec.orientation !== "vertical" && !temporalSeries && (longLabels || data.length > 24))
  )
  const { plotHeight, viewportHeight } = chartLayout(type, horizontal, data.length, fullscreen)
  const minWidth = chartMinWidth(type, horizontal, data.length)
  const showEveryXLabel = axisInterval(data.length, fullscreen)
  const dot = data.length <= 64 ? { r: 3, strokeWidth: 0 } : false

  const formatValue = (value: number) => `${formatNumber(value)}${unit ? ` ${unit}` : ""}`
  // Percentage stacking rescales each category to 100; the legend keeps raw
  // totals so the underlying magnitudes are not lost.
  const percent = !!spec.stacked100 && multi
  const stackProp = spec.stacked || spec.stacked100 ? "stack" : undefined
  const plotData = useMemo(() => {
    if (!percent) return data
    return data.map((row) => {
      const rowTotal = (spec.series ?? []).reduce((sum, entry) => sum + Number(row[entry.name] ?? 0), 0)
      const scaled: Record<string, string | number> = { ...row }
      for (const entry of spec.series ?? []) scaled[entry.name] = rowTotal > 0 ? (Number(row[entry.name]) / rowTotal) * 100 : 0
      return scaled
    })
  }, [data, percent, spec.series])
  const formatTick = (value: number) => percent ? `${formatNumber(Number(value))}%` : formatNumber(Number(value))
  const referenceElement = (axis: "x" | "y") => !spec.reference ? null : axis === "x" ? (
    <ReferenceLine x={spec.reference.value} stroke={colors.tick} strokeDasharray="4 4" strokeOpacity={0.7} label={spec.reference.label ? { value: spec.reference.label, position: "insideTop", fill: colors.tick, fontSize: 10 } : undefined} />
  ) : (
    <ReferenceLine y={spec.reference.value} stroke={colors.tick} strokeDasharray="4 4" strokeOpacity={0.7} label={spec.reference.label ? { value: spec.reference.label, position: "insideTopRight", fill: colors.tick, fontSize: 10 } : undefined} />
  )
  // Direct value labels suit small bar charts; stacked segments stay clean.
  const labelBudget = multi ? data.length * (spec.series?.length ?? 1) <= 24 : data.length <= 24
  const showBarValues = !!spec.showValues && !stackProp && !percent && labelBudget
  const barValueLabels = (position: "top" | "right", dataKey: string) =>
    showBarValues ? (
      <LabelList dataKey={dataKey} position={position} formatter={(value: unknown) => formatNumber(Number(value))} style={{ fill: colors.tick, fontSize: 10 }} />
    ) : null
  const effectiveColorMode = spec.colorMode ?? (multi || type === "donut" || type === "pie" || type === "scatter" ? "categorical" : "accent")
  const chartColor = (index: number) => {
    if (effectiveColorMode === "accent") return colors.primary
    if (effectiveColorMode === "custom") {
      const customColors = spec.colors ?? []
      return customColors.length === 1 ? customColors[0] : customColors[index] ?? colors.primary
    }
    return colors.palette[index % colors.palette.length]
  }
  const pointColours = !multi && (type === "bar" || type === "histogram" || type === "scatter") && effectiveColorMode !== "accent"
  const singleBarCells = pointColours
    ? data.map((_, index) => <Cell key={`bar-cell-${index}`} fill={chartColor(index)} />)
    : null
  const tooltip = percent ? (
    <ChartTooltip multi fallbackColor={colors.primary} formatter={(value) => `${formatNumber(value)}%`} />
  ) : (
    <ChartTooltip unit={unit} multi={multi || type === "donut" || type === "pie"} scatter={type === "scatter"} fallbackColor={colors.primary} />
  )
  const grid = <CartesianGrid stroke={colors.border} strokeOpacity={0.35} vertical={false} />
  const axisTick = { fill: colors.tick, fontSize: 11 }
  const axisName = unit?.trim() || undefined

  let plot: ReactNode
  if (type === "donut" || type === "pie") {
    const isDonut = type === "donut"
    plot = (
      <PieChart>
        <Pie
          data={data}
          dataKey="value"
          nameKey="label"
          innerRadius={isDonut ? "58%" : "0%"}
          outerRadius="80%"
          paddingAngle={isDonut ? 2 : 0}
          strokeWidth={0}
        >
          {data.map((_, index) => <Cell key={index} fill={chartColor(index)} />)}
        </Pie>
        {isDonut && (
          <text x="50%" y="47%" textAnchor="middle" dominantBaseline="central" fill={colors.foreground} style={{ fontSize: formatValue(total).length > 13 ? 12 : 16, fontWeight: 600 }}>
            {formatValue(total)}
          </text>
        )}
        {isDonut && (
          <text x="50%" y="58%" textAnchor="middle" dominantBaseline="central" fill={colors.tick} style={{ fontSize: 10 }}>
            total
          </text>
        )}
        <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
      </PieChart>
    )
  } else if (type === "scatter") {
    // Labels carry numeric x coordinates (validated by the parser); values or
    // series values are y. The unit describes the y axis.
    const scatterRows: Array<Record<string, string | number>> = multi
      ? spec.labels.map((name, index) => {
        const row: Record<string, string | number> = { label: name, x: Number(name) }
        for (const entry of spec.series ?? []) row[entry.name] = entry.values[index]
        return row
      })
      : spec.labels.map((name, index) => ({
        label: name,
        x: Number(name),
        y: spec.values?.[index] ?? 0,
        ...(spec.sizes ? { z: spec.sizes[index] ?? 0 } : {}),
      }))
    const bubble = type === "scatter" && !multi && !!spec.sizes
    plot = (
      <ScatterChart margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
        {grid}
        <XAxis type="number" dataKey="x" tick={axisTick} tickFormatter={(value: number) => formatNumber(Number(value))} axisLine={false} tickLine={false} height={34} tickMargin={6} domain={["auto", "auto"]} />
        <YAxis type="number" dataKey="y" tick={axisTick} tickFormatter={(value: number) => formatNumber(Number(value))} axisLine={false} tickLine={false} width={valueAxisWidth} domain={["auto", "auto"]} label={axisName ? { value: axisName, angle: -90, position: "insideLeft", offset: 10, fill: colors.tick, fontSize: 10 } : undefined} />
        {bubble && <ZAxis type="number" dataKey="z" range={[40, 400]} />}
        <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
        {referenceElement("y")}
        {multi
          ? (spec.series ?? []).map((entry, index) => (
            <Scatter key={entry.name} name={entry.name} data={scatterRows.map((row) => ({ x: row.x, y: row[entry.name], label: row.label }))} dataKey="y" fill={chartColor(index)} />
          ))
          : (
            <Scatter name="points" data={scatterRows} dataKey="y" fill={chartColor(0)}>
              {singleBarCells}
            </Scatter>
          )}
      </ScatterChart>
    )
  } else if (horizontal) {
    const bars = multi
      ? (spec.series ?? []).map((series, index) => (
          <Bar
            key={series.name}
            dataKey={series.name}
            stackId={stackProp}
            fill={chartColor(index)}
            activeBar={false}
            radius={stackProp && index < (spec.series?.length ?? 1) - 1 ? [0, 0, 0, 0] : [0, 4, 4, 0]}
            maxBarSize={24}
          >
            {barValueLabels("right", series.name)}
          </Bar>
        ))
      : (
        <Bar dataKey="value" fill={chartColor(0)} activeBar={false} radius={[0, 4, 4, 0]} maxBarSize={24}>
          {singleBarCells}
          {barValueLabels("right", "value")}
        </Bar>
      )
    plot = (
      <BarChart data={plotData} layout="vertical" margin={{ top: 8, right: 14, bottom: 24, left: 8 }} barCategoryGap={type === "histogram" ? "0%" : "22%"}>
        {grid}
        <XAxis type="number" tick={axisTick} tickFormatter={(value: number) => formatTick(Number(value))} axisLine={false} tickLine={false} width={valueAxisWidth} height={36} label={axisName ? { value: axisName, position: "insideBottom", offset: -8, fill: colors.tick, fontSize: 10 } : undefined} />
        <YAxis type="category" dataKey="label" width={Math.min(170, Math.max(92, Math.max(...data.map((entry) => String(entry.label).length), 8) * 6.5))} tick={axisTick} tickFormatter={(value: string) => truncateLabel(value, 24)} axisLine={false} tickLine={false} />
        <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
        {referenceElement("x")}
        {bars}
      </BarChart>
    )
  } else {
    const isBarLike = type === "bar" || type === "histogram"
    const barGap = type === "histogram" ? "0%" : "22%"
    const categoryAxis = (
      <XAxis
        dataKey="label"
        tick={axisTick}
        tickFormatter={(value: string) => truncateLabel(value, isBarLike ? 14 : 12)}
        interval={showEveryXLabel}
        height={isBarLike ? 30 : 34}
        tickMargin={6}
        axisLine={false}
        tickLine={false}
      />
    )
    const valueAxis = (
      <YAxis
        tick={axisTick}
        tickFormatter={(value: number) => formatTick(Number(value))}
        axisLine={false}
        tickLine={false}
        width={valueAxisWidth}
        label={axisName ? { value: axisName, angle: -90, position: "insideLeft", offset: 10, fill: colors.tick, fontSize: 10 } : undefined}
      />
    )
    if (type === "bar" || type === "histogram") {
      plot = (
        <BarChart data={plotData} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} barCategoryGap={barGap}>
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
          {referenceElement("y")}
          {multi
            ? (spec.series ?? []).map((series, index) => (
                <Bar
                  key={series.name}
                  dataKey={series.name}
                  stackId={stackProp}
                  fill={chartColor(index)}
                  activeBar={false}
                  radius={stackProp && index < (spec.series?.length ?? 1) - 1 ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                  maxBarSize={28}
                >
                  {barValueLabels("top", series.name)}
                </Bar>
              ))
            : (
              <Bar dataKey="value" fill={chartColor(0)} activeBar={false} radius={[4, 4, 0, 0]} maxBarSize={28}>
                {singleBarCells}
                {barValueLabels("top", "value")}
              </Bar>
            )}
        </BarChart>
      )
    } else if (type === "line") {
      plot = (
        <LineChart data={plotData} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
          {referenceElement("y")}
          {multi
            ? (spec.series ?? []).map((series, index) => <Line key={series.name} type="monotone" dataKey={series.name} stroke={chartColor(index)} strokeWidth={2} dot={dot ? { ...dot, fill: chartColor(index) } : false} activeDot={{ r: 5 }} />)
            : <Line type="monotone" dataKey="value" stroke={chartColor(0)} strokeWidth={2} dot={dot ? { ...dot, fill: chartColor(0) } : false} activeDot={{ r: 5 }} />}
        </LineChart>
      )
    } else if (type === "area") {
      plot = (
        <AreaChart data={plotData} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          {grid}
          {categoryAxis}
          {valueAxis}
          <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
          {referenceElement("y")}
          {multi
            ? (spec.series ?? []).map((series, index) => <Area key={series.name} type="monotone" dataKey={series.name} stackId={stackProp} stroke={chartColor(index)} strokeWidth={2} fill={chartColor(index)} fillOpacity={0.14} dot={dot ? { ...dot, fill: chartColor(index) } : false} activeDot={{ r: 5 }} />)
            : <Area type="monotone" dataKey="value" stroke={chartColor(0)} strokeWidth={2} fill={chartColor(0)} fillOpacity={0.14} dot={dot ? { ...dot, fill: chartColor(0) } : false} activeDot={{ r: 5 }} />}
        </AreaChart>
      )
    } else {
      plot = (
        <RadarChart data={data} margin={{ top: 12, right: 24, bottom: 12, left: 24 }} outerRadius="70%">
          <PolarGrid stroke={colors.border} strokeOpacity={0.35} />
          <PolarAngleAxis dataKey="label" tick={axisTick} />
          <PolarRadiusAxis tick={false} axisLine={false} />
          <Tooltip {...CHART_TOOLTIP_PROPS} content={tooltip} cursor={false} />
          {multi
            ? (spec.series ?? []).map((series, index) => <Radar key={series.name} dataKey={series.name} stroke={chartColor(index)} fill={chartColor(index)} fillOpacity={0.25} dot={data.length <= 24} activeDot={{ r: 4 }} />)
            : <Radar dataKey="value" stroke={chartColor(0)} fill={chartColor(0)} fillOpacity={0.25} dot={data.length <= 24} activeDot={{ r: 4 }} />}
        </RadarChart>
      )
    }
  }

  const legendItems = type === "donut" || type === "pie"
    ? data.map((entry, index) => ({ name: String(entry.label), value: Number(entry.value), color: chartColor(index) }))
    : multi
      ? (spec.series ?? []).map((series, index) => ({ name: series.name, value: series.values.reduce((sum, value) => sum + value, 0), color: chartColor(index) }))
      : []
  const truncationNote = spec.truncated
    ? [
        spec.originalPointCount ? `Showing first ${spec.labels.length} of ${spec.originalPointCount} points` : `Showing ${spec.labels.length} points`,
        spec.originalSeriesCount ? `first ${Math.min(spec.originalSeriesCount, 12)} of ${spec.originalSeriesCount} series` : null,
      ].filter(Boolean).join(" and ") + "."
    : null
  const stackNote = spec.stacked100 && multi ? "Shares sum to 100% per category." : null

  const renderChartSurface = () => (
    <MeasuredChartFrame height={viewportHeight} plotHeight={plotHeight} minWidth={minWidth}>
      {plot}
    </MeasuredChartFrame>
  )

  const fullscreenViewer = !fullscreen && (
    <LightboxViewer
      title={`${title ?? "Chart"} fullscreen`}
      contentKey={`${title ?? "chart"}:${spec.labels.join("|")}`}
      trigger={
        <button
          type="button"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title="Open chart fullscreen"
          aria-label="Open chart fullscreen"
        >
          <Maximize2 className="size-4" />
        </button>
      }
    >
      <div style={{ width: "min(1200px, 94vw)", maxWidth: "94vw" }}>
        <ChartWidgetContent spec={spec} fullscreen />
      </div>
    </LightboxViewer>
  )

  return (
    <div className="relative my-3 min-w-0 w-full overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      {title ? (
        <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-4 py-2.5 text-sm font-medium text-foreground">
          <span className="min-w-0 truncate">{title}</span>
          {!fullscreen && fullscreenViewer}
        </div>
      ) : (
        !fullscreen && <div className="absolute right-2 top-2 z-10">{fullscreenViewer}</div>
      )}
      <div className="px-3 pb-2 pt-3 sm:px-4">
        {renderChartSurface()}
        {legendItems.length > 0 && (
          <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {legendItems.map((entry) => {
              const percentage = (type === "donut" || type === "pie") && total > 0 ? ` · ${Math.round((entry.value / total) * 100)}%` : ""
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
        {stackNote && <p className="mt-2 text-[11px] text-muted-foreground">{stackNote}</p>}
      </div>
    </div>
  )
}

interface ChartErrorBoundaryProps {
  children: ReactNode
  title?: string
}

interface ChartErrorBoundaryState {
  error: Error | null
}

class ChartErrorBoundary extends Component<ChartErrorBoundaryProps, ChartErrorBoundaryState> {
  state: ChartErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ChartErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="my-3 rounded-xl border border-destructive/35 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          <p className="font-medium">{this.props.title ?? "Chart"} could not be rendered.</p>
          <p className="mt-1 text-xs text-destructive/80">The underlying data is still available in the message.</p>
        </div>
      )
    }
    return this.props.children
  }
}

const ChartWidget = ({ spec }: { spec: ChartSpec }) => (
  <ChartErrorBoundary title={spec.title}>
    <ChartWidgetContent spec={spec} />
  </ChartErrorBoundary>
)

export default ChartWidget
