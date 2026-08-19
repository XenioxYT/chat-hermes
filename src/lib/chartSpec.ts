/**
 * chartSpec — parser and types for ```chart fenced blocks.
 *
 * The syntax stays compact JSON so the model can emit it reliably. The
 * renderer is responsible for choosing readable layout, while the parser
 * rejects shapes that could produce a misleading visual.
 */

export type ChartType = "bar" | "line" | "area" | "donut"
export type ChartOrientation = "horizontal"

export interface ChartSeries {
  name: string
  values: number[]
}

export interface ChartSpec {
  type: ChartType
  title?: string
  unit?: string
  labels: string[]
  values?: number[]
  series?: ChartSeries[]
  stacked?: boolean
  orientation?: ChartOrientation
  truncated?: boolean
  originalPointCount?: number
  originalSeriesCount?: number
}

export const MAX_POINTS = 12
export const DONUT_MAX = 8
export const MAX_SERIES = 6

const CHART_TYPES = new Set<ChartType>(["bar", "line", "area", "donut"])

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function parseChartSpec(code: string): ChartSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const type = raw.type
    if (typeof type !== "string" || !CHART_TYPES.has(type as ChartType)) return null

    const sourceLabels = Array.isArray(raw.labels) ? raw.labels.map((label) => String(label)) : null
    if (!sourceLabels || sourceLabels.length === 0) return null

    const cap = type === "donut" ? DONUT_MAX : MAX_POINTS
    const hasSeries = Array.isArray(raw.series) && raw.series.length > 0
    const orientation = type === "bar" && raw.orientation === "horizontal" ? "horizontal" : undefined
    let values: number[] | undefined
    let series: ChartSeries[] | undefined
    const pointTruncated = sourceLabels.length > cap
    let truncated = pointTruncated
    let originalSeriesCount: number | undefined

    if (hasSeries) {
      if (type === "donut") return null
      const sourceSeries = raw.series as unknown[]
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
      if (type === "donut" && (rawValues.some((value) => value < 0) || rawValues.reduce((sum, value) => sum + value, 0) <= 0)) {
        return null
      }
      values = rawValues.slice(0, cap)
    }

    return {
      type: type as ChartType,
      title: optionalText(raw.title),
      unit: optionalText(raw.unit),
      labels: sourceLabels.slice(0, cap),
      ...(values !== undefined ? { values } : { series }),
      ...(type === "bar" && raw.stacked === true && series ? { stacked: true } : {}),
      ...(orientation ? { orientation } : {}),
      ...(pointTruncated ? { originalPointCount: sourceLabels.length } : {}),
      ...(originalSeriesCount !== undefined && originalSeriesCount > MAX_SERIES ? { originalSeriesCount } : {}),
    }
  } catch {
    return null
  }
}
