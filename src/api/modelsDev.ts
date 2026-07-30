/**
 * Dynamic model metadata from Models.dev API.
 *
 * Fetches https://models.dev/catalog.json, normalises into our ModelMeta
 * format, and caches in localStorage (1h TTL).  Falls back to the static
 * MODELS_DATA when the API is unreachable.
 *
 * Usage:
 *   import { useModelMeta, useModelMetaInit } from "../api/modelsDev"
 *
 *   // Call once at app startup to trigger the background fetch:
 *   useModelMetaInit()
 *
 *   // In any component:
 *   const meta = useModelMeta()   // Record<string, ModelMeta>, always defined
 */

import { useEffect, useState, useSyncExternalStore } from "react"
import { MODELS_DATA as STATIC_DATA, ModelMeta } from "../data/modelsData"

// ── types ──────────────────────────────────────────────────────────────────

interface ModelsDevCatalog {
  models: Record<string, any>
  providers: Record<string, any>
}

// ── cache ──────────────────────────────────────────────────────────────────

const CACHE_KEY = "hermes_models_dev_v1"
const CACHE_TTL = 3_600_000 // 1 hour

interface CacheEntry {
  timestamp: number
  data: Record<string, ModelMeta>
}

function loadCache(): Record<string, ModelMeta> | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const entry: CacheEntry = JSON.parse(raw)
    if (Date.now() - entry.timestamp < CACHE_TTL) {
      return entry.data
    }
  } catch { /* ignore corrupt cache */ }
  return null
}

function saveCache(data: Record<string, ModelMeta>) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      timestamp: Date.now(),
      data,
    }))
  } catch { /* quota exceeded, silently skip */ }
}

// ── normaliser ─────────────────────────────────────────────────────────────

function normalise(
  fullId: string,
  m: any,
  provName?: string,
  cost?: any,
): ModelMeta {
  const shortId = fullId.includes("/") ? fullId.split("/").pop()! : fullId
  const modalities = m.modalities || {}
  return {
    displayName: m.name || shortId,
    providerName: provName || m.family || fullId.split("/")[0] || "",
    ctxIn: m.limit?.context || 0,
    ctxOut: m.limit?.output || 0,
    structuredOutput: !!m.structured_output,
    vision: (modalities.input || []).includes("image"),
    reasoning: !!m.reasoning,
    openSource: !!m.open_weights,
    license: m.open_weights ? "Open" : "Closed",
    priceIn: cost?.input?.toString() ?? "",
    priceOut: cost?.output?.toString() ?? "",
    priceCacheRead: cost?.cache_read?.toString() ?? "",
    score: "",
  }
}

// ── live store (subscribable without React) ───────────────────────────────

let liveData: Record<string, ModelMeta> = { ...STATIC_DATA }
const subscribers = new Set<() => void>()
let fetchPromise: Promise<void> | null = null

function notify() {
  subscribers.forEach((fn) => fn())
}

function setLiveData(data: Record<string, ModelMeta>) {
  liveData = data
  notify()
}

/** Synchronous read — returns current data immediately. */
export function getModelMeta(): Record<string, ModelMeta> {
  return liveData
}

/** Subscribe to updates (for useSyncExternalStore). */
function subscribeModelMeta(cb: () => void): () => void {
  subscribers.add(cb)
  return () => subscribers.delete(cb)
}

// ── fetch + merge ─────────────────────────────────────────────────────────

async function fetchAndMerge(): Promise<Record<string, ModelMeta>> {
  const res = await fetch("https://models.dev/catalog.json", {
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const raw: ModelsDevCatalog = await res.json()
  const merged: Record<string, ModelMeta> = {}

  // 1st pass: general model data from catalog.models
  for (const [fullId, m] of Object.entries(raw.models || {})) {
    const shortId = fullId.includes("/") ? fullId.split("/").pop()! : fullId
    merged[shortId] = normalise(fullId, m)
  }

  // 2nd pass: provider-specific data (richer names + cost info)
  for (const [provSlug, prov] of Object.entries(raw.providers || {})) {
    const p = prov as any
    const provName = p.name || provSlug
    for (const [modelId, m] of Object.entries(p.models || {})) {
      const md = m as any
      const cost = md.cost
      merged[modelId] = normalise(
        modelId,
        md,
        provName,
        cost,
      )
    }
  }

  return { ...STATIC_DATA, ...merged }
}

/**
 * Kick off a background fetch (idempotent).  Call once from App init.
 */
export function refreshModelMeta(): Promise<void> {
  if (fetchPromise) return fetchPromise

  const cached = loadCache()
  if (cached) {
    setLiveData(cached)
  }

  fetchPromise = (async () => {
    try {
      const data = await fetchAndMerge()
      setLiveData(data)
      saveCache(data)
    } catch (err) {
      console.warn("models.dev fetch failed, using fallback:", err)
      // fall back to whatever we already have (STATIC_DATA or stale cache)
    } finally {
      fetchPromise = null
    }
  })()

  return fetchPromise
}

// ── React hooks ───────────────────────────────────────────────────────────

/**
 * Subscribe to live model metadata.  Returns the current record instantly
 * on every render; re-renders when the background fetch completes.
 */
export function useModelMeta(): Record<string, ModelMeta> {
  return useSyncExternalStore(subscribeModelMeta, getModelMeta, getModelMeta)
}

/**
 * Call once at app startup to trigger the background API fetch.
 * Safe to call from multiple components — the fetch is idempotent.
 */
export function useModelMetaInit(): void {
  useEffect(() => {
    refreshModelMeta()
  }, [])
}
