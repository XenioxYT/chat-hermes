export type MapMode = "directions" | "place" | "view" | "streetview"

export interface MapSpec {
  mode: MapMode
  title?: string
  /** Directions only. A readable place name, postcode, or latitude/longitude pair. */
  origin?: string
  /** Directions only. A readable place name, postcode, or latitude/longitude pair. */
  destination?: string
  /** Place only. The location or business to show. */
  query?: string
  /** View or Street View only. A readable location or latitude/longitude pair. */
  center?: string
  /** Optional zoom for view mode, from 1 to 21. */
  zoom?: number
  /** Google Maps Embed-compatible travel mode. */
  travelMode?: "driving" | "walking" | "bicycling" | "transit" | "flying"
  /** Agent-supplied route information, typically returned by the Routes API. */
  distance?: string
  duration?: string
  normalDuration?: string
}

const MODES = new Set<MapMode>(["directions", "place", "view", "streetview"])
const TRAVEL_MODES = new Set<NonNullable<MapSpec["travelMode"]>>([
  "driving",
  "walking",
  "bicycling",
  "transit",
  "flying",
])

function cleanText(value: unknown, maxLength = 300): string | undefined {
  if (typeof value !== "string") return undefined
  const cleaned = value.trim().replace(/\s+/g, " ")
  return cleaned && cleaned.length <= maxLength ? cleaned : undefined
}

/** Parse the compact JSON used by a ```map fence. Invalid values return null
 * so MarkdownRenderer degrades gracefully to an ordinary code block. */
export function parseMapSpec(code: string): MapSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const mode = raw.mode
    if (typeof mode !== "string" || !MODES.has(mode as MapMode)) return null

    const title = cleanText(raw.title, 120)
    const origin = cleanText(raw.origin)
    const destination = cleanText(raw.destination)
    const query = cleanText(raw.query)
    const center = cleanText(raw.center)
    const distance = cleanText(raw.distance, 60)
    const duration = cleanText(raw.duration, 60)
    const normalDuration = cleanText(raw.normalDuration, 60)
    const travelMode = typeof raw.travelMode === "string" && TRAVEL_MODES.has(raw.travelMode as NonNullable<MapSpec["travelMode"]>)
      ? raw.travelMode as NonNullable<MapSpec["travelMode"]>
      : undefined
    const zoom = typeof raw.zoom === "number" && Number.isInteger(raw.zoom) && raw.zoom >= 1 && raw.zoom <= 21
      ? raw.zoom
      : undefined

    if (mode === "directions" && (!origin || !destination)) return null
    if (mode === "place" && !query) return null
    if ((mode === "view" || mode === "streetview") && !center) return null

    return { mode: mode as MapMode, title, origin, destination, query, center, zoom, travelMode, distance, duration, normalDuration }
  } catch {
    return null
  }
}
