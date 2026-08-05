/**
 * chartSpec — parser and types for ```chart fenced blocks.
 *
 * Spec (compact JSON, kept deliberately small so the model can emit it
 * reliably and cheaply):
 *
 *   {"type": "bar"|"line"|"area"|"donut", "title"?: string, "unit"?: string,
 *    "labels": string[], "values": number[]}                          — single series
 *
 *   {"type": "bar"|"line"|"area", "title"?: string, "unit"?: string,
 *    "labels": string[], "series": [{"name": string, "values": number[]}]}  — multi series
 *
 *   {"type": "bar", "stacked": true, "labels": string[],
 *    "series": [{"name": string, "values": number[]}]}               — stacked bars
 *
 * Rules:
 *   - labels and values/series-values must be non-empty arrays of equal length
 *   - values must all be finite numbers
 *   - exactly one of values (single series) or series (multi series) is allowed;
 *     donut is single-series only
 *   - bar/line/area are capped at MAX_POINTS, donut at DONUT_MAX (slices),
 *     multi-series charts at MAX_SERIES series
 *   - stacked is only meaningful for bar multi-series
 *   - title/unit are optional strings
 *
 * parseChartSpec returns null for invalid JSON, an unknown type, or a
 * malformed shape — the renderer then falls back to a plain code block,
 * so a bad block degrades gracefully (and shows as readable JSON on
 * Discord/Telegram).
 */

export type ChartType = "bar" | "line" | "area" | "donut"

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
}

export const MAX_POINTS = 12
export const DONUT_MAX = 8
export const MAX_SERIES = 6

const CHART_TYPES = new Set<ChartType>(["bar", "line", "area", "donut"])

export function parseChartSpec(code: string): ChartSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const type = raw.type
    if (typeof type !== "string" || !CHART_TYPES.has(type as ChartType)) return null

    const labels = Array.isArray(raw.labels) ? raw.labels.map((l) => String(l)) : null
    if (!labels || labels.length === 0) return null

    const cap = type === "donut" ? DONUT_MAX : MAX_POINTS
    const hasSeries = Array.isArray(raw.series) && raw.series.length > 0

    let values: number[] | undefined
    let series: ChartSeries[] | undefined

    if (hasSeries) {
      // Multi-series: bar/line/area only; each series must match the labels.
      if (type === "donut") return null
      const parsed: ChartSeries[] = []
      for (const s of raw.series.slice(0, MAX_SERIES)) {
        const name = typeof s?.name === "string" && s.name.trim() ? s.name.trim() : null
        const vals = Array.isArray(s?.values) ? s.values.map((v) => Number(v)) : []
        if (!name || vals.length !== labels.length || !vals.every(Number.isFinite)) return null
        parsed.push({ name, values: vals.slice(0, cap) })
      }
      if (parsed.length === 0) return null
      series = parsed
    } else {
      const vals = Array.isArray(raw.values) ? raw.values.map((v) => Number(v)) : null
      if (!vals || vals.length === 0 || vals.length !== labels.length || !vals.every(Number.isFinite)) return null
      values = vals.slice(0, cap)
    }

    return {
      type: type as ChartType,
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title : undefined,
      unit: typeof raw.unit === "string" && raw.unit.trim() ? raw.unit : undefined,
      labels: labels.slice(0, cap),
      ...(values !== undefined ? { values } : { series }),
      ...(type === "bar" && raw.stacked === true && series ? { stacked: true } : {}),
    }
  } catch {
    return null
  }
}
