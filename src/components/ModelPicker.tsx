import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, motion } from "framer-motion"
import { Check, ChevronDown, ChevronRight, Zap, Cpu, Search, Eye, Sparkles, Code, Star, Clock, Loader2 } from "lucide-react"
import { canonicalModelProviderSlug, getModelMetaFor, refreshModelMeta, shortModelId, useModelMeta } from "../api/modelsDev"
import { cn } from "@/lib/utils"
import { useMenuKeyboard } from "@/lib/menuKeys"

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
  const closeDropdown = useCallback(() => setOpen(false), [])
  // Keyboard support without stealing focus from the search input.
  useMenuKeyboard(dropdownRef, closeDropdown, open, false)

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
            <div className="flex items-center gap-1.5 px-[14px] pb-1 pt-2">
              <Star className="size-2.5 fill-amber-600 text-amber-600 dark:fill-amber-400 dark:text-amber-400" />
              <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-foreground/80">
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
                  className={cn("flex items-center rounded-md px-[14px] py-[7px] transition-colors", isActive ? "bg-foreground/[0.06]" : "hover:bg-muted/40")}
                >
                  <button
                    type="button"
                    onClick={() => selectModel(providerSlug, modelId)}
                    className="flex flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                  >
                    <span className={cn("mt-1.5 size-[5px] shrink-0 rounded-full transition-colors", isActive ? "bg-primary" : "border border-[color-mix(in_srgb,var(--border)_70%,transparent)]")} />
                    <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <span className="truncate" title={meta?.displayName || shortName}>
                          {meta?.displayName || shortName}
                        </span>
                        {isActive && (
                          <Check className="size-[11px] shrink-0 text-primary" />
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                        <span>{providerName}</span>
                        {meta && <span> · {fmtCtx(meta.ctxIn)} ctx</span>}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleFavourite(providerSlug, modelId) }}
                    className="flex shrink-0 cursor-pointer items-center rounded-sm p-1 opacity-40 transition-opacity hover:opacity-100"
                    title="Remove from favourites"
                    aria-label={meta ? `Remove ${meta.displayName || shortName} from favourites` : "Remove from favourites"}
                  >
                    <Star className="size-3 fill-amber-600 text-amber-600 dark:fill-amber-400 dark:text-amber-400" />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Recent section */}
        {recentEntries.length > 0 && (
          <div>
            <div className={cn("flex items-center gap-1.5 px-[14px] pb-1 pt-2", favEntries.length > 0 && "border-t border-border/35")}>
              <Clock className="size-2.5 text-muted-foreground" />
              <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-foreground/80">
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
                  className={cn("flex items-center rounded-md px-[14px] py-[7px] transition-colors", isActive ? "bg-foreground/[0.06]" : "hover:bg-muted/40")}
                >
                  <button
                    type="button"
                    onClick={() => selectModel(providerSlug, modelId)}
                    className="flex flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                  >
                    <span className={cn("mt-1.5 size-[5px] shrink-0 rounded-full transition-colors", isActive ? "bg-primary" : "border border-[color-mix(in_srgb,var(--border)_70%,transparent)]")} />
                    <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <span className="truncate" title={meta?.displayName || shortName}>
                          {meta?.displayName || shortName}
                        </span>
                        {isActive && (
                          <Check className="size-[11px] shrink-0 text-primary" />
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                        <span>{providerName}</span>
                        {meta && <span> · {fmtCtx(meta.ctxIn)} ctx</span>}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleFavourite(providerSlug, modelId) }}
                    className="flex shrink-0 cursor-pointer items-center rounded-sm p-1 opacity-40 transition-opacity hover:opacity-100"
                    title="Add to favourites"
                  >
                    <Star className="size-3 text-muted-foreground" />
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
            className={cn(
              "flex w-full items-center gap-1.5 border-0 bg-transparent px-[14px] pb-1 pt-2 text-left",
              normalizedQuery ? "cursor-default" : "cursor-pointer",
              (i > 0 || favEntries.length > 0 || recentEntries.length > 0) && "border-t border-border/35",
            )}
          >
            <span style={{
              flex: 1, display: "flex", alignItems: "center", gap: 6,
            }}>
              <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-foreground/80">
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
                ? <ChevronRight className="size-3 shrink-0 opacity-40" />
                : <ChevronDown className="size-3 shrink-0 opacity-40" />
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
                className={cn("flex items-center rounded-md px-[14px] py-[7px] transition-colors", isActive ? "bg-foreground/[0.06]" : "hover:bg-muted/40")}
              >
                <button
                  type="button"
                  onClick={() => selectModel(section.slug, modelId)}
                  className="flex flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                >
                  <span className={cn("mt-1.5 size-[5px] shrink-0 rounded-full transition-colors", isActive ? "bg-primary" : "border border-[color-mix(in_srgb,var(--border)_70%,transparent)]")} />

                  <div style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <span className="truncate" title={meta?.displayName || shortName}>
                          {meta?.displayName || shortName}
                      </span>
                      {isActive && (
                        <Check className="size-[11px] shrink-0 text-primary" />
                      )}
                    </div>

                    {meta ? (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                        {/* Context */}
                        <span>{fmtCtx(meta.ctxIn)} ctx</span>

                        {/* Vision */}
                        {meta.vision && (
                          <span className="inline-flex items-center gap-0.5 rounded-sm bg-violet-400/15 px-1 text-[9px] text-violet-700 dark:text-violet-400">
                            <Eye className="size-[9px]" />
                            vision
                          </span>
                        )}

                        {/* Reasoning */}
                        {meta.reasoning && (
                          <span className="inline-flex items-center gap-0.5 rounded-sm bg-amber-400/15 px-1 text-[9px] text-amber-700 dark:text-amber-400">
                            <Sparkles className="size-[9px]" />
                            reasoning
                          </span>
                        )}

                        {/* Open source */}
                        {meta.openSource && (
                          <span className="inline-flex items-center gap-0.5 rounded-sm bg-emerald-400/15 px-1 text-[9px] text-emerald-700 dark:text-emerald-400">
                            <Code className="size-[9px]" />
                            open
                          </span>
                        )}

                        {/* Pricing */}
                        {(meta.priceIn || meta.priceOut) && (
                          <span className="rounded-sm bg-slate-400/15 px-1 text-[9px] text-muted-foreground">
                            ${meta.priceIn || "—"} / ${meta.priceOut || "—"}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                        Unknown
                      </div>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); toggleFavourite(section.slug, modelId) }}
                  className={cn("flex shrink-0 cursor-pointer items-center rounded-sm p-1 transition-opacity", isFav ? "opacity-100" : "opacity-40 hover:opacity-100")}
                  title={isFav ? "Remove from favourites" : "Add to favourites"}
                  aria-label={isFav ? `Remove ${meta?.displayName || shortName} from favourites` : `Add ${meta?.displayName || shortName} to favourites`}
                >
                  <Star className={cn("size-3", isFav ? "fill-amber-600 text-amber-600 dark:fill-amber-400 dark:text-amber-400" : "text-muted-foreground")} />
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
          transition-[background-color,color] outline-none hover:bg-muted hover:text-foreground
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
