/**
 * chartSpec — parser and types for ```chart fenced blocks.
 *
 * The syntax stays compact JSON so the model can emit it reliably. The
 * renderer is responsible for choosing readable layout, while the parser
 * rejects shapes that could produce a misleading visual.
 */

export type ChartType = "bar" | "line" | "area" | "donut" | "pie" | "radar" | "scatter" | "histogram"
export type ChartOrientation = "horizontal" | "vertical"
export type ChartColorMode = "accent" | "categorical" | "custom"

export interface ChartSeries {
  name: string
  values: number[]
}

export interface ChartReference {
  value: number
  label?: string
}

export interface ChartSpec {
  type: ChartType
  title?: string
  unit?: string
  labels: string[]
  values?: number[]
  series?: ChartSeries[]
  stacked?: boolean
  stacked100?: boolean
  showValues?: boolean
  reference?: ChartReference
  orientation?: ChartOrientation
  colorMode?: ChartColorMode
  colors?: string[]
  sizes?: number[]
  truncated?: boolean
  originalPointCount?: number
  originalSeriesCount?: number
}

export const MAX_POINTS = 512
export const DONUT_MAX = 24
export const MAX_SERIES = 12
export const MAX_CHART_SOURCE_LENGTH = 1_000_000

const CHART_TYPES = new Set<ChartType>(["bar", "line", "area", "donut", "pie", "radar", "scatter", "histogram"])
const CHART_COLOR_MODES = new Set<ChartColorMode>(["accent", "categorical", "custom"])
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const STACKABLE_TYPES = new Set<ChartType>(["bar", "area"])
const PROPORTION_TYPES = new Set<ChartType>(["donut", "pie"])

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function parseChartColors(
  raw: Record<string, unknown>,
  type: ChartType,
  labelCount: number,
  seriesCount: number,
  cap: number,
): Pick<ChartSpec, "colorMode" | "colors"> {
  const requestedMode = CHART_COLOR_MODES.has(raw.colorMode as ChartColorMode)
    ? raw.colorMode as ChartColorMode
    : undefined
  const rawColors = raw.colors
  // Single lines and areas are one continuous mark (one colour). Single bars,
  // scatter points and pie/donut slices are discrete marks (one colour each).
  const expectedCount = seriesCount > 0 || type === "line" || type === "area"
    ? Math.max(1, seriesCount)
    : labelCount
  const maxCount = seriesCount > 0 ? MAX_SERIES : cap
  const parsedColors = Array.isArray(rawColors)
    ? rawColors.map((value) => typeof value === "string" && HEX_COLOR.test(value) ? value : null)
    : null
  const validColors = parsedColors !== null
    && parsedColors.length > 0
    && (parsedColors.length === 1 || parsedColors.length === expectedCount)
    && parsedColors.every((value): value is string => value !== null)

  if (requestedMode === "accent") return { colorMode: "accent" }
  if (requestedMode === "categorical") return { colorMode: "categorical" }
  if (validColors && (requestedMode === undefined || requestedMode === "custom")) {
    return {
      colorMode: "custom",
      colors: parsedColors.slice(0, maxCount),
    }
  }

  // An invalid optional colour override must not discard valid chart data.
  return {}
}

function parseChartReference(raw: unknown): ChartReference | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const value = Number((raw as { value?: unknown }).value)
  if (!Number.isFinite(value)) return undefined
  const label = optionalText((raw as { label?: unknown }).label)
  return label ? { value, label } : { value }
}

export function parseChartSpec(code: string): ChartSpec | null {
  try {
    if (typeof code !== "string" || code.length > MAX_CHART_SOURCE_LENGTH) return null
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const type = raw.type
    if (typeof type !== "string" || !CHART_TYPES.has(type as ChartType)) return null

    const sourceLabels = Array.isArray(raw.labels) ? raw.labels.map((label) => String(label)) : null
    if (!sourceLabels || sourceLabels.length === 0) return null

    const cap = PROPORTION_TYPES.has(type as ChartType) ? DONUT_MAX : MAX_POINTS
    const hasSeries = Array.isArray(raw.series) && raw.series.length > 0
    const sourceSeries = hasSeries ? raw.series as unknown[] : []
    const colorConfig = parseChartColors(raw as Record<string, unknown>, type as ChartType, sourceLabels.length, sourceSeries.length, cap)
    const orientation =
      (type === "bar" || type === "histogram") && (raw.orientation === "horizontal" || raw.orientation === "vertical")
        ? raw.orientation
        : undefined
    let values: number[] | undefined
    let series: ChartSeries[] | undefined
    const pointTruncated = sourceLabels.length > cap
    let truncated = pointTruncated
    let originalSeriesCount: number | undefined

    if (hasSeries) {
      if (PROPORTION_TYPES.has(type as ChartType)) return null
      if (type === "histogram") return null
      originalSeriesCount = sourceSeries.length
      truncated = truncated || sourceSeries.length > MAX_SERIES
      const parsed: ChartSeries[] = []
      const names = new Set<string>()
      for (const item of sourceSeries.slice(0, MAX_SERIES)) {
        const name = optionalText((item as { name?: unknown })?.name)
        const rawValues = (item as { values?: unknown })?.values
        const parsedValues = Array.isArray(rawValues) ? rawValues.map((value) => Number(value)) : []
        if (!name || names.has(name) || parsedValues.length !== sourceLabels.length || !parsedValues.every(Number.isFinite)) {
          return null
        }
        names.add(name)
        parsed.push({ name, values: parsedValues.slice(0, cap) })
      }
      if (parsed.length === 0) return null
      series = parsed
    } else {
      const rawValues = Array.isArray(raw.values) ? raw.values.map((value) => Number(value)) : null
      if (!rawValues || rawValues.length === 0 || rawValues.length !== sourceLabels.length || !rawValues.every(Number.isFinite)) {
        return null
      }
      if (PROPORTION_TYPES.has(type as ChartType) && (rawValues.some((value) => value < 0) || rawValues.reduce((sum, value) => sum + value, 0) <= 0)) {
        return null
      }
      values = rawValues.slice(0, cap)
    }

    // Scatter uses numeric x coordinates carried in labels, with values or
    // series values as y. Non-numeric labels fall back to a code block rather
    // than plotting categories on a meaningless numeric axis.
    if (type === "scatter") {
      const xCoords = sourceLabels.slice(0, cap).map((label) => Number(label))
      if (!xCoords.every(Number.isFinite)) return null
    }

    const stacking = STACKABLE_TYPES.has(type as ChartType) && !!series
      ? {
        ...(raw.stacked === true ? { stacked: true } : {}),
        ...(raw.stacked100 === true ? { stacked100: true } : {}),
      }
      : {}
    // Percentage stacking is undefined for negative parts, so reject rather
    // than silently reinterpreting the data.
    if (stacking.stacked100) {
      const allValues = (series ?? []).flatMap((entry) => entry.values)
      if (allValues.some((value) => value < 0)) return null
    }

    // Reference lines and value labels only apply to Cartesian charts.
    const reference = type !== "donut" && type !== "pie" && type !== "radar"
      ? parseChartReference(raw.reference)
      : undefined
    const showValues = (type === "bar" || type === "histogram") && raw.showValues === true ? true : undefined

    // Bubble sizes only apply to single-series scatter. An invalid optional
    // array must not discard valid chart data, so it is ignored.
    let sizes: number[] | undefined
    if (type === "scatter" && !hasSeries && Array.isArray(raw.sizes)) {
      const parsedSizes = (raw.sizes as unknown[]).map((value) => Number(value))
      if (
        parsedSizes.length === sourceLabels.length
        && parsedSizes.every((value) => Number.isFinite(value) && value >= 0)
      ) {
        sizes = parsedSizes.slice(0, cap)
      }
    }

    return {
      type: type as ChartType,
      title: optionalText(raw.title),
      unit: optionalText(raw.unit),
      labels: sourceLabels.slice(0, cap),
      ...(values !== undefined ? { values } : { series }),
      ...stacking,
      ...(showValues ? { showValues } : {}),
      ...(sizes ? { sizes } : {}),
      ...(reference ? { reference } : {}),
      ...(orientation ? { orientation } : {}),
      ...colorConfig,
      ...(truncated ? { truncated: true } : {}),
      ...(pointTruncated ? { originalPointCount: sourceLabels.length } : {}),
      ...(originalSeriesCount !== undefined && originalSeriesCount > MAX_SERIES ? { originalSeriesCount } : {}),
    }
  } catch {
    return null
  }
}
