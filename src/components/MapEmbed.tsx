import { Check, ExternalLink, MapPin, Route, Share2 } from "lucide-react"
import { useState } from "react"
import type { MapSpec } from "@/lib/mapSpec"

const EMBED_KEY = import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY?.trim()

function mapsUrl(spec: MapSpec): string {
  const params = new URLSearchParams({ api: "1" })
  if (spec.mode === "directions") {
    params.set("origin", spec.origin!)
    params.set("destination", spec.destination!)
    if (spec.travelMode) params.set("travelmode", spec.travelMode)
    return `https://www.google.com/maps/dir/?${params}`
  }
  if (spec.mode === "place") {
    params.set("query", spec.query!)
    return `https://www.google.com/maps/search/?${params}`
  }
  params.set("query", spec.center!)
  if (spec.zoom) params.set("zoom", String(spec.zoom))
  return `https://www.google.com/maps/search/?${params}`
}

function embedUrl(spec: MapSpec): string | null {
  if (!EMBED_KEY) return null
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
  return spec.query ?? spec.center ?? "Google Maps"
}

/** A compact Google Maps Embed API card. It remains useful without a configured
 * browser-restricted key by offering an ordinary Google Maps deep link. */
export default function MapEmbed({ spec }: { spec: MapSpec }) {
  const [copied, setCopied] = useState(false)
  const iframeUrl = embedUrl(spec)
  const openUrl = mapsUrl(spec)
  const Icon = spec.mode === "directions" ? Route : MapPin
  const metrics = [
    spec.duration ? { label: "ETA", value: spec.duration } : null,
    spec.normalDuration ? { label: "Usual", value: spec.normalDuration } : null,
    spec.distance ? { label: "Distance", value: spec.distance } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>

  async function share() {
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
  }

  return (
    <section className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
            <Icon className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-medium text-foreground">{spec.title ?? (spec.mode === "directions" ? "Directions" : "Map")}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle(spec)}</p>
          </div>
        </div>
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
      {metrics.length ? (
        <div className="flex flex-wrap gap-2 border-t border-border/60 px-4 py-2.5">
          {metrics.map((metric) => (
            <span key={metric.label} className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
              <span className="mr-1 font-medium text-foreground">{metric.value}</span>{metric.label}
            </span>
          ))}
        </div>
      ) : null}
      {iframeUrl ? (
        <iframe
          title={spec.title ?? subtitle(spec)}
          src={iframeUrl}
          className="block h-72 w-full border-0 bg-muted/30"
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <div className="flex h-32 items-center justify-center border-t border-border/60 bg-muted/20 px-4 text-center text-xs text-muted-foreground">
          Google Maps preview is not configured. Use Open to view this map.
        </div>
      )}
    </section>
  )
}
