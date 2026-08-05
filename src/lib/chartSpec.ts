/**
 * chartSpec — parser and types for ```chart fenced blocks.
 *
 * Spec (compact JSON, kept deliberately small so the model can emit it
 * reliably and cheaply):
 *
 *   {"type": "bar"|"line"|"donut", "title"?: string, "unit"?: string,
 *    "labels": string[], "values": number[]}
 *
 * Rules:
 *   - labels and values must be non-empty arrays of equal length
 *   - values must all be finite numbers
 *   - bar/line are capped at MAX_POINTS, donut at DONUT_MAX (slices)
 *   - title/unit are optional strings
 *
 * parseChartSpec returns null for invalid JSON, an unknown type, or a
 * malformed shape — the renderer then falls back to a plain code block,
 * so a bad block degrades gracefully (and shows as readable JSON on
 * Discord/Telegram).
 */

export interface ChartSpec {
  type: "bar" | "line" | "donut"
  title?: string
  unit?: string
  labels: string[]
  values: number[]
}

export const MAX_POINTS = 12
export const DONUT_MAX = 8

const CHART_TYPES = new Set(["bar", "line", "donut"])

export function parseChartSpec(code: string): ChartSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const type = raw.type
    if (typeof type !== "string" || !CHART_TYPES.has(type)) return null

    const labels = Array.isArray(raw.labels) ? raw.labels.map((l) => String(l)) : null
    const values = Array.isArray(raw.values) ? raw.values.map((v) => Number(v)) : null
    if (!labels || !values || labels.length === 0 || labels.length !== values.length) return null
    if (!values.every((v) => Number.isFinite(v))) return null

    const cap = type === "donut" ? DONUT_MAX : MAX_POINTS
    return {
      type: type as ChartSpec["type"],
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title : undefined,
      unit: typeof raw.unit === "string" && raw.unit.trim() ? raw.unit : undefined,
      labels: labels.slice(0, cap),
      values: values.slice(0, cap),
    }
  } catch {
    return null
  }
}
