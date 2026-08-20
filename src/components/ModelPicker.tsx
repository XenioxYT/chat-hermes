import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, motion } from "framer-motion"
import { Check, ChevronDown, ChevronRight, Zap, Cpu, Search, Eye, Sparkles, Code, Star, Clock, Loader2 } from "lucide-react"
import { canonicalModelProviderSlug, getModelMetaFor, refreshModelMeta, shortModelId, useModelMeta } from "../api/modelsDev"

interface ProviderSection {
  slug: string
  name: string
  models: string[]
  is_current: boolean
}

interface ModelPickerProps {
  currentModel: string | null
  currentProvider: string | null
  currentProviderLabel: string | null
  providers: ProviderSection[]
  modelLoading: boolean
  modelChanging: boolean
  displayModel: string
  onModelChange: (provider: string, model: string) => void
  onOpen?: () => void
}

interface DropdownPos {
  top: number
  left: number
  above: boolean
}

const DROPDOWN_WIDTH = 360
const DROPDOWN_MAX_H = 480
const GAP = 6
const VIEWPORT_MARGIN = 8
const FAV_KEY = "webchat_model_favourites"
const RECENT_KEY = "webchat_model_recents"
const RECENT_MAX = 6

/** Parse a composite favourite key "providerSlug:modelId" into its parts. */
function parseFavKey(key: string): { providerSlug: string; modelId: string } | null {
  const idx = key.indexOf(":")
  if (idx === -1) return null
  return { providerSlug: key.slice(0, idx), modelId: key.slice(idx + 1) }
}

/** Build a composite stored key from provider slug + model ID. */
function buildFavKey(providerSlug: string, modelId: string): string {
  return `${providerSlug}:${modelId}`
}

function loadStoredKeys(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : []
  } catch {
    return []
  }
}

function sameModelId(left: string, right: string | null | undefined): boolean {
  if (!right) return false
  return left === right || shortModelId(left) === shortModelId(right)
}

function findProvider(
  providers: ProviderSection[],
  providerSlug: string,
  modelId?: string,
): ProviderSection | undefined {
  if (providerSlug) {
    const exact = providers.find((provider) => provider.slug === providerSlug)
    if (exact) return exact
    const canonical = canonicalModelProviderSlug(providerSlug)
    const aliased = providers.find(
      (provider) => canonicalModelProviderSlug(provider.slug) === canonical,
    )
    if (aliased) return aliased
  }
  if (!modelId) return undefined
  const matching = providers.filter((provider) =>
    provider.models.some((candidate) => sameModelId(candidate, modelId)),
  )
  return matching.find((provider) => provider.is_current) || matching[0]
}

function hasFavourite(
  favourites: string[],
  providerSlug: string,
  modelId: string,
): boolean {
  return favourites.some((key) => sameStoredRoute(key, providerSlug, modelId))
}

function sameStoredRoute(key: string, providerSlug: string, modelId: string): boolean {
  const parsed = parseFavKey(key)
  return Boolean(
    parsed
    && canonicalModelProviderSlug(parsed.providerSlug) === canonicalModelProviderSlug(providerSlug)
    && sameModelId(parsed.modelId, modelId),
  )
}

function fmtCtx(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(0) + "M"
  if (n >= 1_000) return (n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1) + "K"
  return String(n)
}

export function ModelPicker({
  currentModel,
  currentProvider,
  providers,
  modelLoading,
  modelChanging,
  displayModel,
  onModelChange,
  onOpen,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<DropdownPos | null>(null)
  const [search, setSearch] = useState("")
  const [favourites, setFavourites] = useState<string[]>(() => loadStoredKeys(FAV_KEY))
  const [recentModels, setRecentModels] = useState<string[]>(() => loadStoredKeys(RECENT_KEY))
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({})
  const searchRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Build search query matching — MUST be before useEffect that references it
  const normalizedQuery = search.toLowerCase().trim()

  const toggleFavourite = useCallback((providerSlug: string, modelId: string) => {
    const key = buildFavKey(providerSlug, modelId)
    setFavourites((prev) => {
      const alreadySaved = prev.some((storedKey) => sameStoredRoute(storedKey, providerSlug, modelId))
      const next = alreadySaved
        ? prev.filter((storedKey) => !sameStoredRoute(storedKey, providerSlug, modelId))
        : [...prev, key]
      try {
        localStorage.setItem(FAV_KEY, JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  // Select a model: save to recents, then fire callback and close
  const selectModel = useCallback((providerSlug: string, modelId: string) => {
    const key = buildFavKey(providerSlug, modelId)
    setRecentModels((prev) => {
      const next = [key, ...prev.filter((storedKey) => !sameStoredRoute(storedKey, providerSlug, modelId))]
        .slice(0, RECENT_MAX)
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    onModelChange(providerSlug, modelId)
    setOpen(false)
  }, [onModelChange])

  // Reset collapsed sections when dropdown opens or search changes
  useEffect(() => {
    if (!open) return
    if (normalizedQuery) {
      setCollapsedSections({}) // all expanded when searching
    } else {
      const init: Record<string, boolean> = {}
      providers.forEach((p) => {
        if (p.models.length > 0 && !p.is_current) {
          init[p.slug] = true
        }
      })
      setCollapsedSections(init)
    }
  }, [open, normalizedQuery]) // eslint-disable-line react-hooks/exhaustive-deps

  const calcPos = useCallback((dropdownHeight = DROPDOWN_MAX_H) => {
    if (!triggerRef.current) return
    const r = triggerRef.current.getBoundingClientRect()
    const fitsBelow = r.bottom + GAP + dropdownHeight <= window.innerHeight - VIEWPORT_MARGIN
    const fitsAbove = r.top - GAP - dropdownHeight >= VIEWPORT_MARGIN
    const above = !fitsBelow && fitsAbove
    const preferredTop = above ? r.top - GAP - dropdownHeight : r.bottom + GAP
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - dropdownHeight - VIEWPORT_MARGIN)
    const top = Math.min(Math.max(VIEWPORT_MARGIN, preferredTop), maxTop)
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - DROPDOWN_WIDTH - VIEWPORT_MARGIN)
    const left = Math.min(Math.max(VIEWPORT_MARGIN, r.right - DROPDOWN_WIDTH), maxLeft)
    setPos((previous) => (
      previous && previous.top === top && previous.left === left && previous.above === above
        ? previous
        : { top, left, above }
    ))
  }, [])

  const openDropdown = () => {
    void refreshModelMeta()
    onOpen?.()
    calcPos()
    setSearch("")
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (
        !dropdownRef.current?.contains(e.target as Node) &&
        !triggerRef.current?.contains(e.target as Node)
      ) setOpen(false)
    }
    const onScroll = (e: Event) => {
      if (dropdownRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener("mousedown", close)
    window.addEventListener("scroll", onScroll, true)
    return () => {
      document.removeEventListener("mousedown", close)
      window.removeEventListener("scroll", onScroll, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onResize = () => calcPos(dropdownRef.current?.getBoundingClientRect().height)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [open, calcPos])

  // Measure the rendered list so filtering/collapsing cannot push it off-screen.
  useLayoutEffect(() => {
    if (!open || !dropdownRef.current) return
    calcPos(dropdownRef.current.getBoundingClientRect().height)
  }, [open, normalizedQuery, collapsedSections, calcPos])

  // Focus search input when dropdown opens
  useEffect(() => {
    if (open && searchRef.current) {
      // Small delay to let the portal render
      const t = setTimeout(() => searchRef.current?.focus(), 50)
      return () => clearTimeout(t)
    }
  }, [open])

  // Reset search when dropdown closes
  useEffect(() => {
    if (!open) setSearch("")
  }, [open])

  const modelsData = useModelMeta()
  const currentMeta = currentModel
    ? getModelMetaFor(modelsData, currentProvider, currentModel)
    : undefined

  // Pick icon based on model price tier
  const ModelIcon = useMemo(() => {
    if (!currentMeta?.priceIn || currentMeta.priceIn === "—" || currentMeta.priceIn === "") {
      return <Cpu className="size-3 shrink-0 opacity-70" />
    }
    const price = parseFloat(currentMeta.priceIn)
    if (isNaN(price)) return <Cpu className="size-3 shrink-0 opacity-70" />
    if (price === 0 || price < 1) return <Zap className="size-3 shrink-0 opacity-70" />   // free / cheap → lightning
    if (price < 5) return <Cpu className="size-3 shrink-0 opacity-70" />                    // mid → CPU
    return <Sparkles className="size-3 shrink-0 opacity-70" />                              // premium → sparkles
  }, [currentMeta])

  // Build filtered sections
  const sections = useMemo(() => {
    return providers
      .filter((p) => p.models.length > 0)
      .map((p) => {
        let dm = p.models
        if (normalizedQuery) {
          dm = p.models.filter((modelId) => {
            const shortName = shortModelId(modelId)
            const meta = getModelMetaFor(modelsData, p.slug, modelId)
            const displayN = meta?.displayName?.toLowerCase() || ""
            const provN = meta?.providerName?.toLowerCase() || ""
            const shortN = shortName.toLowerCase()
            const query = normalizedQuery
            return shortN.includes(query) || displayN.includes(query) || provN.includes(query)
          })
        }
        return { ...p, displayModels: dm }
      })
      .filter((p) => p.displayModels.length > 0)
  }, [providers, normalizedQuery, modelsData])

  // Build favourites section — only when not searching
  const favEntries = useMemo(() => {
    if (normalizedQuery) return []
    return favourites
      .map((favKey) => {
        const parsed = parseFavKey(favKey)
        if (!parsed) return null
        const { providerSlug, modelId } = parsed
        // Resolve aliases such as opencode-zen to the provider row currently
        // returned by the backend. Keep the favourite even if the live list
        // was truncated and no longer contains this model ID.
        const provider = findProvider(providers, providerSlug, modelId)
        if (!provider) return null
        return { providerSlug: provider.slug, providerName: provider.name, modelId }
      })
      .filter((v): v is { providerSlug: string; providerName: string; modelId: string } => v !== null)
  }, [favourites, providers, normalizedQuery])

  // Build recent section — only when not searching
  const recentEntries = useMemo(() => {
    if (normalizedQuery) return []
    const seen = new Set<string>()
    return recentModels
      .map((recentKey) => {
        const parsed = parseFavKey(recentKey)
        // Support legacy bare-model entries as well as provider:model keys.
        const providerSlug = parsed?.providerSlug || ""
        const modelId = parsed?.modelId || recentKey
        if (!modelId) return null
        const provider = findProvider(providers, providerSlug, modelId)
        if (!provider) return null
        // Don't show models already in favourites, including aliased provider
        // keys such as openai-codex:... versus openai:....
        if (hasFavourite(favourites, provider.slug, modelId)) return null
        // Deduplicate by provider route + model ID, not model ID alone. The
        // same model served by OpenAI and OpenCode is two useful recent routes.
        const identity = `${canonicalModelProviderSlug(provider.slug)}:${shortModelId(modelId)}`
        if (seen.has(identity)) return null
        seen.add(identity)
        return { providerSlug: provider.slug, providerName: provider.name, modelId }
      })
      .filter((v): v is { providerSlug: string; providerName: string; modelId: string } => v !== null)
  }, [recentModels, favourites, providers, normalizedQuery])

  if (modelLoading) return <div className="h-8 w-24 animate-pulse rounded-lg bg-muted/40" />
  if (!currentModel) return null

  const noResults = sections.length === 0 && normalizedQuery.length > 0
  const isEmpty = sections.length === 0

  const dropdown = pos ? createPortal(
    <AnimatePresence>
      {open && (
      <motion.div
        key="model-picker-panel"
        ref={dropdownRef}
        role="dialog"
        aria-label="Choose a model"
        initial={{ opacity: 0, y: pos.above ? 6 : -6, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: pos.above ? 4 : -4, scale: 0.97 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="fixed z-[100] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-xl border border-border/60 bg-background/80 p-0 shadow-2xl backdrop-blur-2xl"
        style={{
          top: pos.top,
          left: pos.left,
          width: DROPDOWN_WIDTH,
          maxHeight: Math.min(DROPDOWN_MAX_H, Math.max(0, window.innerHeight - VIEWPORT_MARGIN * 2)),
          transformOrigin: pos.above ? "bottom right" : "top right",
        }}
      >
      {/* Header with search */}
      <div className="refractive-backdrop sticky top-0 z-10 border-b border-border/60 bg-background p-4 backdrop-blur-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-foreground">Model</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">Choose the model for the next turn</div>
          </div>
          <motion.div
            key={currentModel}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-[150px] truncate rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary"
            title={currentModel || displayModel}
          >
            {displayModel}
          </motion.div>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5 transition-colors focus-within:border-primary/50">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models..."
            onKeyDown={(e) => e.stopPropagation()}
            aria-label="Search models"
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(""); searchRef.current?.focus() }}
              aria-label="Clear model search"
              className="shrink-0 text-sm leading-none text-muted-foreground transition-colors hover:text-foreground"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {noResults ? (
        <p style={{ padding: "16px 14px", textAlign: "center", fontSize: 12,
          color: "var(--muted-foreground, #888)", margin: 0 }}>
          No models match "{search}"
        </p>
      ) : isEmpty ? (
        <p style={{ padding: "16px 14px", textAlign: "center", fontSize: 12,
          color: "var(--muted-foreground, #888)", margin: 0 }}>
          No models available
        </p>
      ) : (
        <>
        {/* Favourites section */}
        {favEntries.length > 0 && (
          <div>
            <div style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "8px 14px 4px",
            }}>
              <Star style={{ width: 10, height: 10, color: "#fbbf24", fill: "#fbbf24" }} />
              <span style={{
                fontSize: 11, fontWeight: 700, letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "#d4d4d4",
              }}>
                Favourites
              </span>
            </div>
            {favEntries.map(({ providerSlug, providerName, modelId }) => {
              const shortName = shortModelId(modelId)
              const isActive = sameModelId(modelId, currentModel)
                && canonicalModelProviderSlug(providerSlug) === canonicalModelProviderSlug(currentProvider)
              const meta = getModelMetaFor(modelsData, providerSlug, modelId)
              return (
                <div
                  key={`fav-${providerSlug}-${modelId}`}
                  style={{
                    display: "flex", alignItems: "center",
                    padding: "7px 14px",
                    background: isActive ? "rgba(255,255,255,0.09)" : "transparent",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => selectModel(providerSlug, modelId)}
                    style={{
                      flex: 1, display: "flex", border: "none", cursor: "pointer", textAlign: "left",
                      background: "transparent", padding: 0,
                    }}
                  >
                    <span style={{
                      width: 5, height: 5, borderRadius: "50%", flexShrink: 0,
                      marginTop: 6,
                      background: isActive ? "var(--primary, #4ade80)" : "transparent",
                      border: isActive ? "none" : "1px solid color-mix(in srgb, var(--border, #555) 70%, transparent)",
                    }} />
                    <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                      <div style={{
                        display: "flex", alignItems: "center", gap: 6,
                        fontSize: 12, fontWeight: 500, color: "#e4e4e4",
                      }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {meta?.displayName || shortName}
                        </span>
                        {isActive && (
                          <Check style={{ width: 11, height: 11, flexShrink: 0, color: "var(--primary, #4ade80)" }} />
                        )}
                      </div>
                      <div style={{ marginTop: 2, fontSize: 10, color: "#888" }}>
                        <span style={{ opacity: 0.7 }}>{providerName}</span>
                        {meta && <span> · {fmtCtx(meta.ctxIn)} ctx</span>}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleFavourite(providerSlug, modelId) }}
                    style={{
                      background: "none", border: "none", cursor: "pointer", padding: "4px",
                      flexShrink: 0, display: "flex", alignItems: "center",
                    }}
                    title="Remove from favourites"
                  >
                    <Star style={{ width: 12, height: 12, color: "#fbbf24", fill: "#fbbf24" }} />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Recent section */}
        {recentEntries.length > 0 && (
          <div>
            <div style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "8px 14px 4px",
              borderTop: favEntries.length > 0
                ? "1px solid color-mix(in srgb, var(--border, #444) 35%, transparent)"
                : undefined,
            }}>
              <Clock style={{ width: 10, height: 10, color: "#94a3b8" }} />
              <span style={{
                fontSize: 11, fontWeight: 700, letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "#d4d4d4",
              }}>
                Recent
              </span>
            </div>
            {recentEntries.map(({ providerSlug, providerName, modelId }) => {
              const shortName = shortModelId(modelId)
              const isActive = sameModelId(modelId, currentModel)
                && canonicalModelProviderSlug(providerSlug) === canonicalModelProviderSlug(currentProvider)
              const meta = getModelMetaFor(modelsData, providerSlug, modelId)
              return (
                <div
                  key={`recent-${providerSlug}-${modelId}`}
                  style={{
                    display: "flex", alignItems: "center",
                    padding: "7px 14px",
                    background: isActive ? "rgba(255,255,255,0.09)" : "transparent",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => selectModel(providerSlug, modelId)}
                    style={{
                      flex: 1, display: "flex", border: "none", cursor: "pointer", textAlign: "left",
                      background: "transparent", padding: 0,
                    }}
                  >
                    <span style={{
                      width: 5, height: 5, borderRadius: "50%", flexShrink: 0,
                      marginTop: 6,
                      background: isActive ? "var(--primary, #4ade80)" : "transparent",
                      border: isActive ? "none" : "1px solid color-mix(in srgb, var(--border, #555) 70%, transparent)",
                    }} />
                    <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                      <div style={{
                        display: "flex", alignItems: "center", gap: 6,
                        fontSize: 12, fontWeight: 500, color: "#e4e4e4",
                      }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {meta?.displayName || shortName}
                        </span>
                        {isActive && (
                          <Check style={{ width: 11, height: 11, flexShrink: 0, color: "var(--primary, #4ade80)" }} />
                        )}
                      </div>
                      <div style={{ marginTop: 2, fontSize: 10, color: "#888" }}>
                        <span style={{ opacity: 0.7 }}>{providerName}</span>
                        {meta && <span> · {fmtCtx(meta.ctxIn)} ctx</span>}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleFavourite(providerSlug, modelId) }}
                    style={{
                      background: "none", border: "none", cursor: "pointer", padding: "4px",
                      flexShrink: 0, display: "flex", alignItems: "center",
                    }}
                    title="Add to favourites"
                  >
                    <Star style={{ width: 12, height: 12, color: "#888", fill: "none" }} />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Provider sections */}
        {sections.map((section, i) => (
        <div key={section.slug}>
          {/* Provider heading — clickable to collapse/expand */}
          <button
            type="button"
            onClick={() => {
              if (!normalizedQuery) {
                setCollapsedSections((prev) => ({
                  ...prev,
                  [section.slug]: !prev[section.slug],
                }))
              }
            }}
            style={{
              display: "flex", alignItems: "center", gap: 6, width: "100%",
              border: "none", background: "transparent", cursor: normalizedQuery ? "default" : "pointer",
              padding: "8px 14px 4px",
              borderTop: i > 0 || favEntries.length > 0 || recentEntries.length > 0
                ? "1px solid color-mix(in srgb, var(--border, #444) 35%, transparent)"
                : undefined,
              textAlign: "left",
            }}
          >
            <span style={{
              flex: 1, display: "flex", alignItems: "center", gap: 6,
            }}>
              <span style={{
                fontSize: 11, fontWeight: 700, letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "#d4d4d4",
              }}>
                {section.name}
              </span>
              {section.is_current && (
                <span style={{
                  fontSize: 9, fontWeight: 600, padding: "1px 5px",
                  borderRadius: 4,
                  background: "color-mix(in srgb, var(--primary, #4ade80) 16%, transparent)",
                  color: "var(--primary, #4ade80)",
                }}>
                  active
                </span>
              )}
            </span>
            {!normalizedQuery && (
              collapsedSections[section.slug]
                ? <ChevronRight style={{ width: 12, height: 12, opacity: 0.4, flexShrink: 0 }} />
                : <ChevronDown style={{ width: 12, height: 12, opacity: 0.4, flexShrink: 0 }} />
            )}
          </button>

          {/* Models — hidden when collapsed (and not searching) */}
          {(!collapsedSections[section.slug] || normalizedQuery) && section.displayModels.map((modelId) => {
            const shortName = shortModelId(modelId)
            const isActive = sameModelId(modelId, currentModel)
              && canonicalModelProviderSlug(section.slug) === canonicalModelProviderSlug(currentProvider)
            const meta = getModelMetaFor(modelsData, section.slug, modelId)
            const isFav = hasFavourite(favourites, section.slug, modelId)
            return (
              <div
                key={`${section.slug}-${modelId}`}
                style={{
                  display: "flex", alignItems: "center",
                  padding: "7px 14px",
                  background: isActive ? "rgba(255,255,255,0.09)" : "transparent",
                }}
              >
                <button
                  type="button"
                  onClick={() => selectModel(section.slug, modelId)}
                  style={{
                    flex: 1, display: "flex", border: "none", cursor: "pointer", textAlign: "left",
                    background: "transparent", padding: 0,
                  }}
                >
                  <span style={{
                    width: 5, height: 5, borderRadius: "50%", flexShrink: 0,
                    marginTop: 6,
                    background: isActive ? "var(--primary, #4ade80)" : "transparent",
                    border: isActive ? "none" : "1px solid color-mix(in srgb, var(--border, #555) 70%, transparent)",
                    transition: "background 0.15s",
                  }} />

                  <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                    <div style={{
                      display: "flex", alignItems: "center", gap: 6,
                      fontSize: 12, fontWeight: 500,
                      color: "#e4e4e4",
                    }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {meta?.displayName || shortName}
                      </span>
                      {isActive && (
                        <Check style={{ width: 11, height: 11, flexShrink: 0,
                          color: "var(--primary, #4ade80)" }} />
                      )}
                    </div>

                    {meta ? (
                      <div style={{
                        display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap",
                        marginTop: 2, fontSize: 10,
                        color: "#a6a6a6",
                      }}>
                        {/* Context */}
                        <span>{fmtCtx(meta.ctxIn)} ctx</span>

                        {/* Vision */}
                        {meta.vision && (
                          <span style={{
                            background: "rgba(129,140,248,0.15)",
                            color: "#818cf8",
                            padding: "0 4px", borderRadius: 3, fontSize: 9,
                            display: "inline-flex", alignItems: "center", gap: 2,
                          }}>
                            <Eye style={{ width: 9, height: 9 }} />
                            vision
                          </span>
                        )}

                        {/* Reasoning */}
                        {meta.reasoning && (
                          <span style={{
                            background: "rgba(251,191,36,0.15)",
                            color: "#fbbf24",
                            padding: "0 4px", borderRadius: 3, fontSize: 9,
                            display: "inline-flex", alignItems: "center", gap: 2,
                          }}>
                            <Sparkles style={{ width: 9, height: 9 }} />
                            reasoning
                          </span>
                        )}

                        {/* Open source */}
                        {meta.openSource && (
                          <span style={{
                            background: "rgba(52,211,153,0.15)",
                            color: "#34d399",
                            padding: "0 4px", borderRadius: 3, fontSize: 9,
                            display: "inline-flex", alignItems: "center", gap: 2,
                          }}>
                            <Code style={{ width: 9, height: 9 }} />
                            open
                          </span>
                        )}

                        {/* Pricing */}
                        {(meta.priceIn || meta.priceOut) && (
                          <span style={{
                            background: "rgba(148,163,184,0.12)",
                            color: "#94a3b8",
                            padding: "0 4px", borderRadius: 3, fontSize: 9,
                          }}>
                            ${meta.priceIn || "—"} / ${meta.priceOut || "—"}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div style={{
                        marginTop: 2, fontSize: 10, color: "#666",
                      }}>
                        Unknown
                      </div>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); toggleFavourite(section.slug, modelId) }}
                  style={{
                    background: "none", border: "none", cursor: "pointer", padding: "4px",
                    flexShrink: 0, display: "flex", alignItems: "center",
                    opacity: isFav ? 1 : 0.35,
                  }}
                  title={isFav ? "Remove from favourites" : "Add to favourites"}
                >
                  <Star style={{
                    width: 12, height: 12,
                    color: isFav ? "#fbbf24" : "#888",
                    fill: isFav ? "#fbbf24" : "none",
                  }} />
                </button>
              </div>
            )
          })}
        </div>
      ))}
        </>
      )}
      </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  ) : null

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <motion.button
        ref={triggerRef}
        type="button"
        onClick={() => open ? setOpen(false) : openDropdown()}
        disabled={modelChanging}
        whileTap={{ scale: 0.97 }}
        transition={{ duration: 0.12 }}
        className={`
          inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg
          border border-transparent px-2 text-xs font-medium text-muted-foreground/80
          transition-all outline-none hover:bg-muted hover:text-foreground
          focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30
          disabled:pointer-events-none disabled:opacity-50
          ${open
            ? "bg-muted text-foreground"
            : ""
          }
        `}
        title={currentModel}
      >
        {modelChanging ? <Loader2 className="size-3.5 animate-spin" /> : ModelIcon}
        <span className="max-w-[120px] truncate">{displayModel}</span>
        <ChevronDown
          className={`size-3 shrink-0 opacity-50 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </motion.button>
      {dropdown}
    </div>
  )
}
