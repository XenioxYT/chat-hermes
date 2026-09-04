import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { Check, ChevronDown, ExternalLink, MapPin, MapPinned, Route, Share2, Star } from "lucide-react"
import type { MapPlace, MapSpec } from "@/lib/mapSpec"
import { cn } from "@/lib/utils"

const EMBED_KEY = import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY?.trim()
const TILE_SOURCE = "https://tile.openstreetmap.org"
const TILE_SIZE = 256
const TILE_ZOOM_MIN = 3
const TILE_ZOOM_MAX = 18

type Point = { x: number; y: number }
type MapSize = { width: number; height: number }

function mapsUrl(spec: MapSpec, place?: MapPlace): string {
  const params = new URLSearchParams({ api: "1" })
  if (spec.mode === "directions") {
    params.set("origin", spec.origin!)
    params.set("destination", spec.destination!)
    if (spec.travelMode) params.set("travelmode", spec.travelMode)
    return `https://www.google.com/maps/dir/?${params}`
  }

  const selectedPlace = place ?? spec.places?.[0]
  const query = selectedPlace
    ? `${selectedPlace.name}${selectedPlace.address ? `, ${selectedPlace.address}` : ""}`
    : spec.query ?? spec.center ?? "Google Maps"
  params.set("query", query)
  return `https://www.google.com/maps/search/?${params}`
}

function embedUrl(spec: MapSpec): string | null {
  if (!EMBED_KEY || spec.mode === "places") return null
  const params = new URLSearchParams({ key: EMBED_KEY })
  if (spec.mode === "directions") {
    params.set("origin", spec.origin!)
    params.set("destination", spec.destination!)
    if (spec.travelMode) params.set("mode", spec.travelMode)
  } else if (spec.mode === "place") {
    params.set("q", spec.query!)
  } else {
    if (spec.mode === "streetview") params.set("location", spec.center!)
    else params.set("center", spec.center!)
    if (spec.zoom) params.set("zoom", String(spec.zoom))
  }
  return `https://www.google.com/maps/embed/v1/${spec.mode}?${params}`
}

function subtitle(spec: MapSpec): string {
  if (spec.mode === "directions") return `${spec.origin} → ${spec.destination}`
  if (spec.mode === "places") return `${spec.places?.length ?? 0} places`
  return spec.query ?? spec.center ?? "Google Maps"
}

function placeUrl(place: MapPlace): string {
  if (place.url) return place.url
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name}${place.address ? `, ${place.address}` : ""}`)}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Web-Mercator world coordinates used to position OSM tiles and markers. */
function project(latitude: number, longitude: number, zoom: number): Point {
  const safeLatitude = clamp(latitude, -85.05112878, 85.05112878)
  const scale = TILE_SIZE * 2 ** zoom
  const sin = Math.sin((safeLatitude * Math.PI) / 180)
  return {
    x: ((longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

function placeCenter(places: MapPlace[]): { latitude: number; longitude: number } {
  if (!places.length) return { latitude: 0, longitude: 0 }
  return {
    latitude: places.reduce((sum, place) => sum + place.latitude, 0) / places.length,
    longitude: places.reduce((sum, place) => sum + place.longitude, 0) / places.length,
  }
}

function fitZoom(places: MapPlace[], size: MapSize): number {
  if (places.length <= 1) return 15
  const usableWidth = Math.max(320, size.width * 0.72)
  const usableHeight = Math.max(240, size.height * 0.68)
  let chosen = TILE_ZOOM_MIN
  for (let zoom = TILE_ZOOM_MIN; zoom <= TILE_ZOOM_MAX; zoom += 1) {
    const points = places.map((place) => project(place.latitude, place.longitude, zoom))
    const width = Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x))
    const height = Math.max(...points.map((point) => point.y)) - Math.min(...points.map((point) => point.y))
    if (width <= usableWidth && height <= usableHeight) chosen = zoom
    else break
  }
  return clamp(chosen, TILE_ZOOM_MIN, 16)
}

function ratingLabel(place: MapPlace): string | null {
  if (place.rating === undefined) return null
  return place.rating.toFixed(1)
}

function MultiPlaceMap({
  places,
  requestedZoom,
  selectedIndex,
  onSelect,
}: {
  places: MapPlace[]
  requestedZoom?: number
  selectedIndex: number
  onSelect: (index: number) => void
}) {
  const mapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<MapSize>({ width: 760, height: 460 })
  const [zoomOffset, setZoomOffset] = useState(0)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"))
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const dragStartRef = useRef<{ pointer: Point; pan: Point } | null>(null)
  const center = useMemo(() => placeCenter(places), [places])
  const baseZoom = useMemo(() => requestedZoom ?? fitZoom(places, size), [places, requestedZoom, size])
  const zoom = clamp(baseZoom + zoomOffset, TILE_ZOOM_MIN, TILE_ZOOM_MAX)
  const centerWorld = project(center.latitude, center.longitude, zoom)
  const topLeft = {
    x: centerWorld.x - size.width / 2 - pan.x,
    y: centerWorld.y - size.height / 2 - pan.y,
  }

  useEffect(() => {
    const element = mapRef.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      setSize({ width: element.clientWidth || 760, height: element.clientHeight || 460 })
    })
    observer.observe(element)
    setSize({ width: element.clientWidth || 760, height: element.clientHeight || 460 })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const updateTheme = () => setDark(root.classList.contains("dark"))
    updateTheme()
    const observer = new MutationObserver(updateTheme)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  const tiles = useMemo(() => {
    const tileMinX = Math.floor(topLeft.x / TILE_SIZE) - 1
    const tileMaxX = Math.ceil((topLeft.x + size.width) / TILE_SIZE) + 1
    const tileMinY = Math.floor(topLeft.y / TILE_SIZE) - 1
    const tileMaxY = Math.ceil((topLeft.y + size.height) / TILE_SIZE) + 1
    const worldTiles = 2 ** zoom
    const result: Array<{ key: string; x: number; y: number; left: number; top: number }> = []

    for (let worldX = tileMinX; worldX <= tileMaxX; worldX += 1) {
      for (let tileY = tileMinY; tileY <= tileMaxY; tileY += 1) {
        if (tileY < 0 || tileY >= worldTiles) continue
        const tileX = ((worldX % worldTiles) + worldTiles) % worldTiles
        result.push({
          key: `${tileX}-${tileY}-${worldX}`,
          x: tileX,
          y: tileY,
          left: worldX * TILE_SIZE - topLeft.x,
          top: tileY * TILE_SIZE - topLeft.y,
        })
      }
    }
    return result
  }, [size.height, size.width, topLeft.x, topLeft.y, zoom])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target
    if (target instanceof Element && target.closest("button, a")) return
    dragStartRef.current = {
      pointer: { x: event.clientX, y: event.clientY },
      pan,
    }
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    const next = {
      x: start.pan.x + event.clientX - start.pointer.x,
      y: start.pan.y + event.clientY - start.pointer.y,
    }
    setPan({
      x: clamp(next.x, -size.width * 1.5, size.width * 1.5),
      y: clamp(next.y, -size.height * 1.5, size.height * 1.5),
    })
  }

  const finishPointerPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      ref={mapRef}
      className={cn(
        "relative h-[min(62vh,36rem)] min-h-[360px] overflow-hidden bg-muted/60 select-none touch-none",
        dragging ? "cursor-grabbing" : "cursor-grab",
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointerPan}
      onPointerCancel={finishPointerPan}
      role="region"
      aria-label={`Map showing ${places.length} places`}
    >
      <div className="pointer-events-none absolute inset-0 bg-muted/50">
        {tiles.map((tile) => (
          <img
            key={tile.key}
            src={`${TILE_SOURCE}/${zoom}/${tile.x}/${tile.y}.png`}
            alt=""
            draggable={false}
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute max-w-none select-none"
            style={{
              width: TILE_SIZE,
              height: TILE_SIZE,
              left: tile.left,
              top: tile.top,
              // OSM has a bright, readable base layer. In dark mode invert and
              // desaturate it rather than using Carto's key-gated dark tiles.
              filter: dark ? "invert(0.88) grayscale(0.7) brightness(0.86) contrast(1.12)" : undefined,
            }}
          />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-0 bg-background/0" />

      {places.map((place, index) => {
        const point = project(place.latitude, place.longitude, zoom)
        const left = point.x - topLeft.x
        const top = point.y - topLeft.y
        const active = index === selectedIndex
        const hovered = index === hoveredIndex
        const showCard = active || hovered
        const rating = ratingLabel(place)
        return (
          <a
            key={place.placeId ?? `${place.name}-${index}`}
            href={placeUrl(place)}
            target="_blank"
            rel="noreferrer"
            onClick={() => onSelect(index)}
            onMouseEnter={() => setHoveredIndex(index)}
            onMouseLeave={() => setHoveredIndex(null)}
            onFocus={() => setHoveredIndex(index)}
            onBlur={() => setHoveredIndex(null)}
            className={cn(
              "group absolute z-10 flex -translate-x-1/2 -translate-y-full flex-col items-center text-left transition-transform hover:z-30 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
              showCard && "z-30",
            )}
            style={{ left, top }}
            aria-label={`Open ${place.name} in Google Maps${rating ? `, rated ${rating}` : ""}`}
            title={`Open ${place.name} in Google Maps`}
          >
            <span
              className={cn(
                "flex size-9 items-center justify-center rounded-full border-2 border-primary-foreground/80 bg-primary text-xs font-bold text-accent-text-foreground shadow-md transition-transform duration-150 group-hover:scale-125 group-focus-visible:scale-125",
                active && "ring-4 ring-primary/30",
              )}
            >
              {index + 1}
            </span>
            <span
              className={cn(
                "pointer-events-auto absolute bottom-full left-1/2 mb-2 hidden w-56 -translate-x-1/2 flex-col rounded-xl border border-border/80 bg-card/95 p-3 text-left text-foreground shadow-xl backdrop-blur-md",
                showCard && "flex",
              )}
            >
              <span className="truncate text-sm font-semibold">{place.name}</span>
              {place.address && <span className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{place.address}</span>}
              <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                {rating && (
                  <span className="inline-flex items-center gap-1 font-medium text-foreground">
                    <Star className="size-3 fill-primary text-accent-text" aria-hidden="true" />
                    {rating}
                    {place.reviewCount !== undefined && <span className="font-normal text-muted-foreground">({place.reviewCount.toLocaleString()} reviews)</span>}
                  </span>
                )}
                {place.openNow !== undefined && (
                  <span className={place.openNow ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
                    {place.openNow ? "Open now" : "Closed"}
                  </span>
                )}
              </span>
              <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-accent-text">
                Open in Google Maps
                <ExternalLink className="size-3" aria-hidden="true" />
              </span>
            </span>
          </a>
        )
      })}

      <div className="absolute right-3 top-3 z-40 flex flex-col overflow-hidden rounded-lg border border-border/60 bg-background/90 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={() => setZoomOffset((value) => Math.min(value + 1, 8))}
          className="flex size-9 items-center justify-center border-b border-border/60 text-lg text-foreground transition-colors hover:bg-accent"
          aria-label="Zoom map in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setZoomOffset((value) => Math.max(value - 1, -8))}
          className="flex size-9 items-center justify-center text-lg text-foreground transition-colors hover:bg-accent"
          aria-label="Zoom map out"
        >
          −
        </button>
      </div>
      <div className="absolute bottom-2 left-2 z-30 rounded-md border border-border/70 bg-card/95 px-2 py-1 text-[10px] text-muted-foreground shadow-sm backdrop-blur">
        © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">OpenStreetMap</a> contributors
      </div>
    </div>
  )
}

function PlaceList({ places, selectedIndex, onSelect }: { places: MapPlace[]; selectedIndex: number; onSelect: (index: number) => void }) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="border-t border-border/60">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        aria-expanded={expanded}
      >
        <span>Place list</span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums">{places.length}</span>
          <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
        </span>
      </button>
      {expanded && (
        <div className="grid gap-2 border-t border-border/60 p-3 sm:grid-cols-2">
          {places.map((place, index) => {
            const rating = ratingLabel(place)
            return (
              <div
                key={place.placeId ?? `${place.name}-${index}`}
                className={cn(
                  "flex items-start gap-2 rounded-xl border border-border/60 bg-background/30 p-2.5 transition-colors",
                  index === selectedIndex && "border-primary/50 bg-primary/5",
                )}
              >
                <button type="button" onClick={() => onSelect(index)} className="min-w-0 flex-1 text-left">
                  <p className="truncate text-sm font-medium text-foreground">{place.name}</p>
                  {place.address && <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{place.address}</p>}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    {rating && (
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        <Star className="size-3 fill-primary text-accent-text" aria-hidden="true" />
                        {rating}
                        {place.reviewCount !== undefined && <span className="font-normal text-muted-foreground">({place.reviewCount.toLocaleString()})</span>}
                      </span>
                    )}
                    {place.openNow !== undefined && (
                      <span className={place.openNow ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
                        {place.openNow ? "Open now" : "Closed"}
                      </span>
                    )}
                    {place.distance && <span className="text-muted-foreground">{place.distance}</span>}
                  </div>
                </button>
                <a
                  href={placeUrl(place)}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  title={`Open ${place.name} in Google Maps`}
                  aria-label={`Open ${place.name} in Google Maps`}
                >
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** A Google Maps card with an optional multi-place map surface. */
export default function MapEmbed({ spec }: { spec: MapSpec }) {
  const [copied, setCopied] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const iframeUrl = embedUrl(spec)
  const openUrl = mapsUrl(spec, spec.places?.[selectedIndex])
  const Icon = spec.mode === "directions" ? Route : spec.mode === "places" ? MapPinned : MapPin
  const metrics = [
    spec.duration ? { label: "ETA", value: spec.duration } : null,
    spec.normalDuration ? { label: "Usual", value: spec.normalDuration } : null,
    spec.distance ? { label: "Distance", value: spec.distance } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>

  const share = useCallback(async () => {
    const title = spec.title ?? (spec.mode === "directions" ? "Directions" : "Map")
    try {
      if (navigator.share) {
        await navigator.share({ title, text: subtitle(spec), url: openUrl })
        return
      }
      await navigator.clipboard.writeText(openUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // A cancelled native share is normal. Leave the card unchanged.
    }
  }, [openUrl, spec])

  const places = spec.places ?? []
  const isMultiPlace = spec.mode === "places" && places.length > 0

  return (
    <section className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
          aria-expanded={!collapsed}
        >
          <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-accent-text">
            <Icon className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-medium text-foreground">{spec.title ?? (spec.mode === "directions" ? "Directions" : isMultiPlace ? "Places" : "Map")}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle(spec)}</p>
          </div>
          <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", !collapsed && "rotate-180")} aria-hidden="true" />
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={share}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Share or copy Google Maps link"
          >
            {copied ? <Check className="size-3" aria-hidden="true" /> : <Share2 className="size-3" aria-hidden="true" />}
            <span>{copied ? "Copied" : "Share"}</span>
          </button>
          <a
            href={openUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Open in Google Maps"
          >
            <span>Open</span>
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {!collapsed && (
        <>
          {metrics.length ? (
            <div className="flex flex-wrap gap-2 border-t border-border/60 px-4 py-2.5">
              {metrics.map((metric) => (
                <span key={metric.label} className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                  <span className="mr-1 font-medium text-foreground">{metric.value}</span>{metric.label}
                </span>
              ))}
            </div>
          ) : null}
          {isMultiPlace ? (
            <>
              <MultiPlaceMap
                places={places}
                requestedZoom={spec.zoom}
                selectedIndex={selectedIndex}
                onSelect={setSelectedIndex}
              />
              <PlaceList places={places} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
            </>
          ) : iframeUrl ? (
            <iframe
              title={spec.title ?? subtitle(spec)}
              src={iframeUrl}
              className="block h-[min(62vh,36rem)] min-h-[360px] w-full border-0 bg-muted/30"
              loading="lazy"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          ) : (
            <div className="flex min-h-[180px] items-center justify-center border-t border-border/60 bg-muted/20 px-4 text-center text-xs text-muted-foreground">
              Google Maps preview is not configured. Use Open to view this map.
            </div>
          )}
        </>
      )}
    </section>
  )
}
