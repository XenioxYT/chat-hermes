export type MapMode = "directions" | "place" | "places" | "view" | "streetview"

export interface MapPlace {
  /** Stable key from Google Places when available. */
  placeId?: string
  name: string
  address?: string
  latitude: number
  longitude: number
  rating?: number
  reviewCount?: number
  openNow?: boolean
  distance?: string
  type?: string
  url?: string
}

export interface MapSpec {
  mode: MapMode
  title?: string
  /** Directions only. A readable place name, postcode, or latitude/longitude pair. */
  origin?: string
  /** Directions only. A readable place name, postcode, or latitude/longitude pair. */
  destination?: string
  /** Place only. The location or business to show. */
  query?: string
  /** Places mode. Multiple Google Places with coordinates and optional metadata. */
  places?: MapPlace[]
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

const MODES = new Set<MapMode>(["directions", "place", "places", "view", "streetview"])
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

function coordinate(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return undefined
  return value
}

function parsePlace(raw: unknown): MapPlace | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const location = value.location && typeof value.location === "object" && !Array.isArray(value.location)
    ? value.location as Record<string, unknown>
    : undefined
  const name = cleanText(value.name ?? value.displayName, 160)
  const latitude = coordinate(value.latitude ?? value.lat ?? location?.latitude, -90, 90)
  const longitude = coordinate(value.longitude ?? value.lng ?? value.lon ?? location?.longitude, -180, 180)
  if (!name || latitude === undefined || longitude === undefined) return null

  const rating = coordinate(value.rating, 0, 5)
  const rawReviewCount = value.reviewCount ?? value.review_count ?? value.user_ratings_total
  const reviewCount = typeof rawReviewCount === "number" && Number.isInteger(rawReviewCount) && rawReviewCount >= 0
    ? rawReviewCount
    : undefined
  const rawUrl = value.url ?? value.googleMapsUri ?? value.google_maps_uri
  const url = typeof rawUrl === "string" && /^https?:\/\//i.test(rawUrl.trim())
    ? rawUrl.trim()
    : undefined

  return {
    placeId: cleanText(value.placeId ?? value.place_id, 200),
    name,
    address: cleanText(value.address ?? value.formattedAddress ?? value.formatted_address, 240),
    latitude,
    longitude,
    rating,
    reviewCount,
    openNow: typeof (value.openNow ?? value.open_now) === "boolean" ? (value.openNow ?? value.open_now) as boolean : undefined,
    distance: cleanText(value.distance, 60),
    type: cleanText(value.type, 80),
    url,
  }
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

    const places = Array.isArray(raw.places)
      ? raw.places.slice(0, 20).map(parsePlace)
      : undefined
    if (places && places.some((place) => place === null)) return null
    const validPlaces = places?.filter((place): place is MapPlace => place !== null)

    if (mode === "directions" && (!origin || !destination)) return null
    if (mode === "place" && !query) return null
    if (mode === "places" && (!validPlaces || validPlaces.length === 0)) return null
    if ((mode === "view" || mode === "streetview") && !center) return null

    return {
      mode: mode as MapMode,
      title,
      origin,
      destination,
      query,
      places: validPlaces,
      center,
      zoom,
      travelMode,
      distance,
      duration,
      normalDuration,
    }
  } catch {
    return null
  }
}
