import { useState, useRef, useEffect, useCallback } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, Zap, Eye } from "lucide-react"

interface ProviderSection {
  slug: string
  name: string
  models: string[]
  is_current: boolean
}

interface ModelMeta {
  quant: string
  ctxInput: number
  ctxOutput: number
  vision: boolean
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

const DROPDOWN_WIDTH = 320
const DROPDOWN_MAX_H = 480
const GAP = 6

const MODEL_META: Record<string, ModelMeta> = {
  "deepseek-v4-pro":            { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "deepseek-v4-pro-precision":  { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "deepseek-v4-pro-lightning":  { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "deepseek-v4-flash":          { quant: "Q4_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "deepseek-v3.2":              { quant: "Q6_K",   ctxInput: 163_840,   ctxOutput: 163_840,  vision: false },
  "mimo-v2.5-pro":              { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "mimo-v2.5-pro-precision":    { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "glm-5.2":                    { quant: "Q8_0",   ctxInput: 1_000_000, ctxOutput: 131_072, vision: false },
  "glm-5.1":                    { quant: "Q8_0",   ctxInput: 202_752,   ctxOutput: 202_752,  vision: false },
  "glm-5.1-precision":          { quant: "Q8_0",   ctxInput: 202_752,   ctxOutput: 202_752,  vision: false },
  "greg-2-ultra":               { quant: "int4",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: false },
  "greg-2-super":               { quant: "int4",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: false },
  "greg-1-mini":                { quant: "Q4_0",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: true },
  "greg-1":                     { quant: "Q4_0",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: false },
  "greg-1-super":               { quant: "Q4_0",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: false },
  "greg-rp":                    { quant: "Q4_0",   ctxInput: 229_376,   ctxOutput: 229_376,  vision: false },
  "kimi-k2.7-code":             { quant: "int4",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: false },
  "kimi-k2.6":                  { quant: "int4",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "kimi-k2.6-precision":        { quant: "int4",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "kimi-k2.5":                  { quant: "Q4_K_M", ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "kimi-k2.5-lightning":        { quant: "530b",   ctxInput: 131_072,   ctxOutput: 32_768,   vision: true },
  "glm-5":                      { quant: "Q4_0",   ctxInput: 202_752,   ctxOutput: 202_752,  vision: false },
  "glm-4.7":                    { quant: "Q8_0",   ctxInput: 202_752,   ctxOutput: 202_752,  vision: false },
  "glm-4.7-flash":              { quant: "fp8",    ctxInput: 202_752,   ctxOutput: 131_072,  vision: false },
  "gemma-4-31b-it":             { quant: "Q4_0",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "minimax-m2.5":               { quant: "awq",    ctxInput: 204_800,   ctxOutput: 131_072,  vision: false },
  "qwen3.6-27b":                { quant: "Q4_0",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "qwen3.5-397b-a17b":          { quant: "Q4_0",   ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
  "qwen3.5-9b":                 { quant: "fp8",    ctxInput: 262_144,   ctxOutput: 262_144,  vision: true },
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
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const calcPos = useCallback(() => {
    if (!triggerRef.current) return
    const r = triggerRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom
    const above = spaceBelow < DROPDOWN_MAX_H + GAP && r.top > DROPDOWN_MAX_H + GAP
    let left = r.right - DROPDOWN_WIDTH
    if (left < 8) left = 8
    setPos({ top: above ? r.top - GAP : r.bottom + GAP, left, above })
  }, [])

  const openDropdown = () => { calcPos(); setOpen(true) }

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

  const sections = providers
    .filter((p) => p.models.length > 0)
    .map((p) => ({
      ...p,
      displayModels: p.models,
      extra: 0,
    }))

  if (modelLoading) return <div className="h-6 w-24 animate-pulse rounded-md bg-muted/40" />
  if (!currentModel) return null

  const dropdown = open && pos ? createPortal(
    <div
      ref={dropdownRef}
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
        backdropFilter: "blur(20px) saturate(180%)",
        WebkitBackdropFilter: "blur(20px) saturate(180%)",
        background: "color-mix(in srgb, var(--popover, #1c1c1e) 60%, transparent)",
        border: "1px solid color-mix(in srgb, var(--border, #444) 55%, transparent)",
        boxShadow: "0 8px 40px rgba(0,0,0,0.28)",
      }}
    >
      {/* Header */}
      <div style={{
        padding: "10px 14px 8px",
        borderBottom: "1px solid color-mix(in srgb, var(--border, #444) 45%, transparent)",
        position: "sticky", top: 0, zIndex: 1,
        background: "color-mix(in srgb, var(--popover, #1c1c1e) 75%, transparent)",
        backdropFilter: "blur(20px) saturate(180%)",
        WebkitBackdropFilter: "blur(20px) saturate(180%)",
      }}>
        <p style={{
          margin: 0, fontSize: 10, fontWeight: 700,
          letterSpacing: "0.13em", textTransform: "uppercase",
          color: "#b4b4b4",
        }}>
          Select model
        </p>
      </div>

      {sections.length === 0 ? (
        <p style={{ padding: "16px 14px", textAlign: "center", fontSize: 12,
          color: "var(--muted-foreground, #888)", margin: 0 }}>
          No models available
        </p>
      ) : sections.map((section, i) => (
        <div key={section.slug}>
          {/* Provider heading */}
          <div style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "8px 14px 4px",
            borderTop: i > 0
              ? "1px solid color-mix(in srgb, var(--border, #444) 35%, transparent)"
              : undefined,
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
          </div>

          {/* Models */}
          {section.displayModels.map((modelId) => {
            const shortName = modelId.includes("/") ? modelId.split("/").pop()! : modelId
            const isActive = modelId === currentModel && section.slug === currentProvider
            const meta = MODEL_META[modelId]
            return (
              <button
                key={`${section.slug}-${modelId}`}
                type="button"
                onClick={() => { onModelChange(section.slug, modelId); setOpen(false) }}
                style={{
                  display: "flex",
                  width: "100%",
                  padding: "7px 14px",
                  background: isActive
                    ? "rgba(255,255,255,0.09)"
                    : "transparent",
                  border: "none", cursor: "pointer", textAlign: "left",
                }}
                onMouseEnter={(e) => {
                  if (!isActive)
                    (e.currentTarget as HTMLButtonElement).style.background =
                      "rgba(255,255,255,0.07)"
                }}
                onMouseLeave={(e) => {
                  if (!isActive)
                    (e.currentTarget as HTMLButtonElement).style.background = "transparent"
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
                      {shortName}
                    </span>
                    {isActive && (
                      <Check style={{ width: 11, height: 11, flexShrink: 0,
                        color: "var(--primary, #4ade80)" }} />
                    )}
                  </div>

                  {meta && (
                    <div style={{
                      display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap",
                      marginTop: 2, fontSize: 10,
                      color: "#a6a6a6",
                    }}>
                      <span style={{
                        background: "rgba(255,255,255,0.06)",
                        padding: "0 4px", borderRadius: 3, fontSize: 9,
                      }}>
                        {meta.quant}
                      </span>
                      <span>{fmtCtx(meta.ctxInput)} / {fmtCtx(meta.ctxOutput)}</span>
                      {meta.vision && (
                        <Eye style={{ width: 10, height: 10, color: "#8a8a8a" }} />
                      )}
                    </div>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      ))}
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
        <Zap className="size-3 shrink-0 opacity-70" />
        <span className="max-w-[120px] truncate">{displayModel}</span>
        <ChevronDown
          className={`size-3 shrink-0 opacity-50 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {dropdown}
    </div>
  )
}
