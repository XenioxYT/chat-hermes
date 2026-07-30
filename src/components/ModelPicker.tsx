import { useState, useRef, useEffect, useCallback, useMemo } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, ChevronRight, Zap, Cpu, Search, Eye, Sparkles, Code, Star, Clock } from "lucide-react"
import { useModelMeta } from "../api/modelsDev"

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
}

interface DropdownPos {
  top: number
  left: number
  above: boolean
}

const DROPDOWN_WIDTH = 360
const DROPDOWN_MAX_H = 480
const GAP = 6
const FAV_KEY = "webchat_model_favourites"
const RECENT_KEY = "webchat_model_recents"
const RECENT_MAX = 6

/** Parse a composite favourite key "providerSlug:modelId" into its parts. */
function parseFavKey(key: string): { providerSlug: string; modelId: string } | null {
  const idx = key.indexOf(":")
  if (idx === -1) return null
  return { providerSlug: key.slice(0, idx), modelId: key.slice(idx + 1) }
}

/** Build a composite favourite key from provider slug + model ID. */
function buildFavKey(providerSlug: string, modelId: string): string {
  return `${providerSlug}:${modelId}`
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
}: ModelPickerProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<DropdownPos | null>(null)
  const [search, setSearch] = useState("")
  const [favourites, setFavourites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAV_KEY)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [recentModels, setRecentModels] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({})
  const searchRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Build search query matching — MUST be before useEffect that references it
  const normalizedQuery = search.toLowerCase().trim()

  const toggleFavourite = useCallback((providerSlug: string, modelId: string) => {
    const key = buildFavKey(providerSlug, modelId)
    setFavourites((prev) => {
      const next = prev.includes(key)
        ? prev.filter((k) => k !== key)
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
      const next = [key, ...prev.filter((k) => k !== key)].slice(0, RECENT_MAX)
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

  const calcPos = useCallback(() => {
    if (!triggerRef.current) return
    const r = triggerRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom
    const above = spaceBelow < DROPDOWN_MAX_H + GAP && r.top > DROPDOWN_MAX_H + GAP
    let left = r.right - DROPDOWN_WIDTH
    if (left < 8) left = 8
    setPos({ top: above ? r.top - GAP : r.bottom + GAP, left, above })
  }, [])

  const openDropdown = () => { calcPos(); setSearch(""); setOpen(true) }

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
    const onResize = () => calcPos()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [open, calcPos])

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
  const shortName = currentModel?.includes("/") ? currentModel.split("/").pop()! : currentModel || ""
  const currentMeta = shortName ? (modelsData[shortName] || modelsData[currentModel || ""]) : undefined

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
            const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
            const meta = modelsData[shortName] || modelsData[modelId]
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
  }, [providers, normalizedQuery])

  // Build favourites section — only when not searching
  const favEntries = useMemo(() => {
    if (normalizedQuery) return []
    return favourites
      .map((favKey) => {
        const parsed = parseFavKey(favKey)
        if (!parsed) return null
        const { providerSlug, modelId } = parsed
        // Find the provider to get its display name
        const provider = providers.find((p) => p.slug === providerSlug)
        if (!provider) return null
        // Verify the model still exists under this provider
        if (!provider.models.includes(modelId)) return null
        return { providerSlug, providerName: provider.name, modelId }
      })
      .filter((v): v is { providerSlug: string; providerName: string; modelId: string } => v !== null)
  }, [favourites, providers, normalizedQuery])

  // Build recent section — only when not searching
  const recentEntries = useMemo(() => {
    if (normalizedQuery) return []
    const seen = new Set<string>()
    return recentModels
      .map((favKey) => {
        const parsed = parseFavKey(favKey)
        if (!parsed) return null
        const { providerSlug, modelId } = parsed
        const provider = providers.find((p) => p.slug === providerSlug)
        if (!provider) return null
        if (!provider.models.includes(modelId)) return null
        // Don't show models already in favourites
        if (favourites.includes(favKey)) return null
        // Deduplicate by modelId (same model from any provider might appear twice)
        const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
        if (seen.has(shortName)) return null
        seen.add(shortName)
        return { providerSlug, providerName: provider.name, modelId }
      })
      .filter((v): v is { providerSlug: string; providerName: string; modelId: string } => v !== null)
  }, [recentModels, favourites, providers, normalizedQuery])

  if (modelLoading) return <div className="h-6 w-24 animate-pulse rounded-md bg-muted/40" />
  if (!currentModel) return null

  const noResults = sections.length === 0 && normalizedQuery.length > 0
  const isEmpty = sections.length === 0

  const dropdown = open && pos ? createPortal(
    <div
      ref={dropdownRef}
      className="refractive-backdrop"
      style={{
        position: "fixed",
        ...(pos.above
          ? { bottom: window.innerHeight - pos.top }
          : { top: pos.top }),
        left: pos.left,
        width: DROPDOWN_WIDTH,
        maxHeight: DROPDOWN_MAX_H,
        zIndex: 9999,
        borderRadius: 12,
        overflowY: "auto",
        background: "color-mix(in srgb, var(--popover, #1c1c1e) 60%, transparent)",
        border: "1px solid color-mix(in srgb, var(--border, #444) 55%, transparent)",
        boxShadow: "0 8px 40px rgba(0,0,0,0.28)",
      }}
    >
      {/* Header with search */}
      <div className="refractive-backdrop" style={{
        padding: "8px 10px",
        borderBottom: "1px solid color-mix(in srgb, var(--border, #444) 45%, transparent)",
        position: "sticky", top: 0, zIndex: 1,
        background: "color-mix(in srgb, var(--popover, #1c1c1e) 75%, transparent)",
      }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 6,
          borderRadius: 6,
          border: "1px solid color-mix(in srgb, var(--border, #555) 50%, transparent)",
          background: "rgba(255,255,255,0.04)",
          padding: "4px 8px",
        }}>
          <Search style={{ width: 12, height: 12, color: "#888", flexShrink: 0 }} />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models..."
            onKeyDown={(e) => e.stopPropagation()}
            style={{
              flex: 1, minWidth: 0,
              background: "transparent",
              border: "none", outline: "none",
              fontSize: 12, color: "#e4e4e4",
              fontFamily: "inherit",
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(""); searchRef.current?.focus() }}
              style={{
                background: "none", border: "none", cursor: "pointer",
                color: "#888", fontSize: 13, padding: 0, lineHeight: 1,
              }}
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
              const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
              const isActive = modelId === currentModel && providerSlug === currentProvider
              const meta = modelsData[shortName] || modelsData[modelId]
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
              const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
              const isActive = modelId === currentModel && providerSlug === currentProvider
              const meta = modelsData[shortName] || modelsData[modelId]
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
            const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
            const isActive = modelId === currentModel && section.slug === currentProvider
            const meta = modelsData[shortName] || modelsData[modelId]
            const isFav = favourites.includes(buildFavKey(section.slug, modelId))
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
    </div>,
    document.body
  ) : null

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => open ? setOpen(false) : openDropdown()}
        disabled={modelChanging}
        className={`
          flex items-center gap-1.5 rounded-md border px-2 py-1
          text-[11px] font-medium transition-all duration-150
          ${open
            ? "border-border bg-accent/60 text-foreground"
            : "border-border/40 bg-transparent text-muted-foreground hover:border-border hover:bg-accent/40 hover:text-foreground"
          }
          disabled:opacity-40
        `}
        title={currentModel}
      >
        {ModelIcon}
        <span className="max-w-[120px] truncate">{displayModel}</span>
        <ChevronDown
          className={`size-3 shrink-0 opacity-50 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {dropdown}
    </div>
  )
}
