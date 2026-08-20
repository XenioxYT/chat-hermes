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

import { useEffect, useSyncExternalStore } from "react"
import { MODELS_DATA as STATIC_DATA, ModelMeta } from "../data/modelsData"

// ── types ──────────────────────────────────────────────────────────────────

interface ModelsDevCatalog {
  models: Record<string, any>
  providers: Record<string, any>
}

// ── cache ──────────────────────────────────────────────────────────────────

// v2 stores provider-scoped metadata as well as the short-ID fallback.  The
// v1 cache flattened every provider into one record, so the last provider
// visited could overwrite the real price for the route the user selected.
const CACHE_KEY = "hermes_models_dev_v2"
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

/** Return the model ID used by models.dev provider model maps. */
export function shortModelId(modelId: string): string {
  const clean = String(modelId || "").trim()
  const slash = clean.lastIndexOf("/")
  return slash >= 0 ? clean.slice(slash + 1) : clean
}

/**
 * Map Hermes provider aliases to the corresponding models.dev provider slug.
 * The inference route, not the model name, determines which price is correct.
 */
export function canonicalModelProviderSlug(providerSlug: string | null | undefined): string {
  const slug = String(providerSlug || "").trim().toLowerCase()
  if (slug === "openai-codex" || slug === "openai-api") return "openai"
  if (slug === "opencode-zen") return "opencode"
  return slug
}

function providerCandidates(providerSlug: string): string[] {
  const raw = String(providerSlug || "").trim().toLowerCase()
  const canonical = canonicalModelProviderSlug(raw)
  const aliases = canonical === "openai"
    ? ["openai-codex", "openai-api"]
    : canonical === "opencode"
      ? ["opencode-zen"]
      : []
  return Array.from(new Set([canonical, raw, ...aliases].filter(Boolean)))
}

function providerMetaKey(providerSlug: string, modelId: string): string {
  return `${canonicalModelProviderSlug(providerSlug)}:${shortModelId(modelId)}`
}

// ── normaliser ─────────────────────────────────────────────────────────────

function normalise(
  fullId: string,
  m: any,
  provName?: string,
  cost?: any,
): ModelMeta {
  const shortId = shortModelId(fullId)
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
let lastFetchAt = 0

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

/**
 * Resolve metadata for the actual provider route first, then fall back to the
 * generic short-ID record. This prevents OpenCode/Codex rows from inheriting
 * whichever provider happened to be iterated last in catalog.json.
 */
export function getModelMetaFor(
  data: Record<string, ModelMeta>,
  providerSlug: string | null | undefined,
  modelId: string,
): ModelMeta | undefined {
  const rawId = String(modelId || "").trim()
  const ids = rawId === shortModelId(rawId) ? [rawId] : [rawId, shortModelId(rawId)]
  for (const provider of providerCandidates(providerSlug || "")) {
    for (const id of ids) {
      const scoped = data[providerMetaKey(provider, id)]
      if (scoped) return scoped
    }
  }
  for (const id of ids) {
    if (data[id]) return data[id]
  }
  return undefined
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
  const merged: Record<string, ModelMeta> = { ...STATIC_DATA }

  // 1st pass: general model data from catalog.models
  for (const [fullId, m] of Object.entries(raw.models || {})) {
    const shortId = shortModelId(fullId)
    const next = normalise(fullId, m)
    const previous = merged[shortId]
    // The general catalogue carries capabilities but no provider pricing.
    // Preserve a useful static price when the live general entry is empty.
    merged[shortId] = {
      ...previous,
      ...next,
      priceIn: next.priceIn || previous?.priceIn || "",
      priceOut: next.priceOut || previous?.priceOut || "",
      priceCacheRead: next.priceCacheRead || previous?.priceCacheRead || "",
    }
  }

  // 2nd pass: provider-specific data (richer names + cost info)
  for (const [provSlug, prov] of Object.entries(raw.providers || {})) {
    const p = prov as any
    const provName = p.name || provSlug
    for (const [modelId, m] of Object.entries(p.models || {})) {
      const md = m as any
      const cost = md.cost
      const providerMeta = normalise(
        modelId,
        md,
        provName,
        cost,
      )
      // Keep every route's metadata. A short ID such as
      // deepseek-v4-flash is served by many providers at different prices.
      merged[providerMetaKey(provSlug, modelId)] = providerMeta
    }
  }

  return merged
}

/**
 * Kick off a background fetch (idempotent).  Call once from App init.
 */
export function refreshModelMeta(): Promise<void> {
  if (fetchPromise) return fetchPromise
  if (lastFetchAt && Date.now() - lastFetchAt < CACHE_TTL) return Promise.resolve()

  const cached = loadCache()
  if (cached) {
    setLiveData(cached)
  }

  fetchPromise = (async () => {
    try {
      const data = await fetchAndMerge()
      setLiveData(data)
      saveCache(data)
      lastFetchAt = Date.now()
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
    let cancelled = false
    let scheduled = false
    let idleId: number | undefined
    let timeoutId: number
    const load = () => {
      if (cancelled || scheduled) return
      scheduled = true
      if (idleId !== undefined) (window as any).cancelIdleCallback?.(idleId)
      window.clearTimeout(timeoutId)
      void refreshModelMeta()
    }
    idleId = (window as any).requestIdleCallback?.(load, { timeout: 5_000 })
    timeoutId = window.setTimeout(load, 4_000)
    return () => {
      cancelled = true
      if (idleId !== undefined) (window as any).cancelIdleCallback?.(idleId)
      window.clearTimeout(timeoutId)
    }
  }, [])
}
