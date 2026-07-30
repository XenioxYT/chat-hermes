import { useState, useEffect, useRef } from "react"
import {
  Check,
  Palette,
  ExternalLink,
  Plus,
  X,
  Sun,
  MessageSquare,
  RotateCcw,
  Sliders,
} from "lucide-react"
import { Card } from "../ui/card"
import { Button } from "../ui/button"
import { Badge } from "../ui/badge"
import { fetchUserSettings, saveUserSettings } from "../../api/client"
import type { ExtraSettings } from "../../api/client"
import {
  applyAccent,
  reapplyAccent,
  applyBlurStrength,
  resetBlurStrength,
  hexToOklch,
  oklchToHex,
  getCurrentAccentHex,
  ACCENT_PRESETS,
} from "../../lib/theme"

interface AppearanceTabProps {
  onClose: () => void
}

export default function AppearanceTab({ onClose }: AppearanceTabProps) {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    return (localStorage.getItem("webchat_theme") as "dark" | "light") || "dark"
  })
  const [currentAccent, setCurrentAccent] = useState("")
  const [saving, setSaving] = useState(false)

  // Extra settings (stored in the `extra` JSON field)
  const [extra, setExtra] = useState<ExtraSettings>({})
  const [customColors, setCustomColors] = useState<string[]>([])
  const [colorMode, setColorMode] = useState<"static" | "time" | "message_count">("static")
  const [blurStrength, setBlurStrength] = useState(32)

  // Colour picker state
  const [pickerHex, setPickerHex] = useState("#22c55e")
  const [showPicker, setShowPicker] = useState(false)
  const pickerInputRef = useRef<HTMLInputElement>(null)

  // Load saved settings on mount
  useEffect(() => {
    fetchUserSettings()
      .then((s) => {
        if (s.accent_color) {
          setCurrentAccent(s.accent_color)
          applyAccent(s.accent_color)
        }
        if (s.theme) {
          setTheme(s.theme)
        }

        const ext = s.extra || {}
        setExtra(ext)
        setCustomColors(ext.custom_colors || [])
        setColorMode(ext.color_mode || "static")

        const bs = ext.blur_strength ?? 32
        setBlurStrength(bs)
        if (ext.blur_strength !== undefined) {
          applyBlurStrength(bs)
        }
      })
      .catch(() => {
        // No saved settings — use defaults
      })
  }, [])

  // ── Persist extra settings ────────────────────────────────────
  const persistExtra = (updatedExtra: ExtraSettings) => {
    setExtra(updatedExtra)
    setSaving(true)
    saveUserSettings({ extra: updatedExtra }).finally(() => {
      setSaving(false)
      window.dispatchEvent(new CustomEvent("user-settings-changed"))
    })
  }

  // ── Accent colour ─────────────────────────────────────────────
  const handleAccentChange = (oklch: string) => {
    setCurrentAccent(oklch)
    applyAccent(oklch)
    setSaving(true)
    saveUserSettings({ accent_color: oklch }).finally(() => {
      setSaving(false)
      window.dispatchEvent(new CustomEvent("user-settings-changed"))
    })
  }

  // ── Custom colour picker ──────────────────────────────────────
  const handlePickerChange = () => {
    const hex = pickerInputRef.current?.value || "#22c55e"
    setPickerHex(hex)
    const oklch = hexToOklch(hex)
    handleAccentChange(oklch)
  }

  const handleSaveCustomColour = () => {
    const hex = pickerInputRef.current?.value || "#22c55e"
    const oklch = hexToOklch(hex)
    if (!customColors.includes(oklch)) {
      const updated = [...customColors, oklch]
      setCustomColors(updated)
      persistExtra({ ...extra, custom_colors: updated })
    }
    handleAccentChange(oklch)
  }

  const handleRemoveCustomColour = (oklch: string) => {
    const updated = customColors.filter((c) => c !== oklch)
    setCustomColors(updated)
    persistExtra({ ...extra, custom_colors: updated })
  }

  // ── Colour mode ───────────────────────────────────────────────
  const handleColorModeChange = (mode: "static" | "time" | "message_count") => {
    setColorMode(mode)
    persistExtra({ ...extra, color_mode: mode })
    if (mode === "static" && currentAccent) {
      applyAccent(currentAccent)
    }
  }

  // ── Theme ─────────────────────────────────────────────────────
  const handleThemeChange = (t: "dark" | "light") => {
    setTheme(t)
    document.documentElement.classList.toggle("dark", t === "dark")
    if (currentAccent) reapplyAccent(currentAccent)
    localStorage.setItem("webchat_theme", t)
    saveUserSettings({ theme: t })
      .catch(() => {})
      .finally(() => window.dispatchEvent(new CustomEvent("user-settings-changed")))
  }

  // ── Blur strength ─────────────────────────────────────────────
  const handleBlurChange = (val: number) => {
    const clamped = Math.min(100, Math.max(0, val))
    setBlurStrength(clamped)
    applyBlurStrength(clamped)
    persistExtra({ ...extra, blur_strength: clamped })
  }

  const handleBlurReset = () => {
    setBlurStrength(32)
    resetBlurStrength()
    persistExtra({ ...extra, blur_strength: 32 })
  }

  // ── Render helpers ────────────────────────────────────────────
  const renderColourSwatch = (oklch: string, active: boolean, onClick: () => void) => (
    <button
      key={oklch}
      onClick={onClick}
      className={`group flex items-center justify-center rounded-full transition-all ${
        active ? "ring-2 ring-primary ring-offset-2 ring-offset-background scale-110" : ""
      }`}
      title={oklch}
    >
      <div
        className="size-8 rounded-full transition-transform group-hover:scale-110"
        style={{ background: `oklch(${oklch})` }}
      />
    </button>
  )

  return (
    <div className="space-y-8 max-w-xl">
      {/* ── Theme ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Theme</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Choose between dark and light mode.
        </p>
        <div className="flex gap-2">
          <button
            onClick={() => handleThemeChange("dark")}
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm transition-all ${
              theme === "dark"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/30 text-muted-foreground hover:border-border/50"
            }`}
          >
            <div className="size-4 rounded-full bg-foreground" />
            Dark
            {theme === "dark" && <Check className="size-3.5 text-primary" />}
          </button>
          <button
            onClick={() => handleThemeChange("light")}
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm transition-all ${
              theme === "light"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/30 text-muted-foreground hover:border-border/50"
            }`}
          >
            <div className="size-4 rounded-full border border-border bg-white" />
            Light
            {theme === "light" && <Check className="size-3.5 text-primary" />}
          </button>
        </div>
      </div>

      {/* ── Accent Colour ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Accent Colour</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Changes the primary colour across buttons, badges, highlights, and borders.
        </p>

        {/* Presets */}
        <div className="flex flex-wrap gap-3 mb-4">
          {ACCENT_PRESETS.map((preset) => {
            const isActive = currentAccent === preset.oklch
            return (
              <button
                key={preset.name}
                onClick={() => handleAccentChange(preset.oklch)}
                className={`group flex flex-col items-center gap-1.5 rounded-xl border p-3 transition-all ${
                  isActive
                    ? "border-primary/40 bg-primary/8"
                    : "border-border/20 hover:border-border/40 hover:bg-card/50"
                }`}
              >
                <div
                  className="size-8 rounded-full transition-transform group-hover:scale-110"
                  style={{ background: `oklch(${preset.oklch})` }}
                />
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {preset.name}
                </span>
              </button>
            )
          })}
        </div>

        {/* Custom colour picker */}
        <div className="rounded-xl border border-border/20 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Custom Colour</span>
            <div className="flex items-center gap-2">
              <div className="relative">
                <input
                  ref={pickerInputRef}
                  type="color"
                  value={pickerHex}
                  onChange={handlePickerChange}
                  className="size-7 cursor-pointer rounded-md border border-border/30 bg-transparent p-0.5"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="gap-1 h-7 text-[11px]"
                onClick={handleSaveCustomColour}
              >
                <Plus className="size-3" />
                Save
              </Button>
            </div>
          </div>

          {/* Saved custom colours */}
          {customColors.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {customColors.map((oklch) => (
                <div key={oklch} className="group relative">
                  {renderColourSwatch(oklch, currentAccent === oklch, () =>
                    handleAccentChange(oklch),
                  )}
                  <button
                    onClick={() => handleRemoveCustomColour(oklch)}
                    className="absolute -top-1 -right-1 size-4 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Remove colour"
                  >
                    <X className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Dynamic Colour ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <RotateCcw className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Dynamic Colour</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Let the accent colour change automatically based on context.
        </p>

        <div className="flex flex-col gap-2">
          {/* Static (default) */}
          <button
            onClick={() => handleColorModeChange("static")}
            className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm transition-all text-left ${
              colorMode === "static"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/20 text-muted-foreground hover:border-border/40"
            }`}
          >
            <Palette className="size-4 shrink-0" />
            <div className="flex flex-col">
              <span className="text-xs font-medium">Static</span>
              <span className="text-[10px] text-muted-foreground">
                Use the selected accent colour at all times
              </span>
            </div>
            {colorMode === "static" && <Check className="size-3.5 text-primary ml-auto" />}
          </button>

          {/* Time of day */}
          <button
            onClick={() => handleColorModeChange("time")}
            className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm transition-all text-left ${
              colorMode === "time"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/20 text-muted-foreground hover:border-border/40"
            }`}
          >
            <Sun className="size-4 shrink-0" />
            <div className="flex flex-col">
              <span className="text-xs font-medium">Time of Day</span>
              <span className="text-[10px] text-muted-foreground">
                Cycles through colours every 3 hours
              </span>
            </div>
            {colorMode === "time" && <Check className="size-3.5 text-primary ml-auto" />}
          </button>

          {/* Message count */}
          <button
            onClick={() => handleColorModeChange("message_count")}
            className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm transition-all text-left ${
              colorMode === "message_count"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/20 text-muted-foreground hover:border-border/40"
            }`}
          >
            <MessageSquare className="size-4 shrink-0" />
            <div className="flex flex-col">
              <span className="text-xs font-medium">Message Count</span>
              <span className="text-[10px] text-muted-foreground">
                Changes colour per message; resets on new conversation
              </span>
            </div>
            {colorMode === "message_count" && <Check className="size-3.5 text-primary ml-auto" />}
          </button>
        </div>
      </div>

      {/* ── Blur Strength ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Sliders className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Blur Strength</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Controls the backdrop blur intensity across all glass surfaces. <br />
          <span className="text-[10px]">
            <strong>Glass</strong> uses your value, <strong>Heavy</strong> uses 1.5&times;,
            <strong> Backdrop</strong> uses 0.5&times;.
          </span>
        </p>

        <div className="rounded-xl border border-border/20 p-4 space-y-3">
          <div className="flex items-center gap-3">
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={blurStrength}
              onChange={(e) => handleBlurChange(Number(e.target.value))}
              className="flex-1 h-1.5 appearance-none rounded-full bg-border/40 accent-primary cursor-pointer
                [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:rounded-full
                [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer"
            />
            <span className="text-xs font-mono text-muted-foreground w-12 text-right">
              {blurStrength}px
            </span>
            <button
              onClick={handleBlurReset}
              className="text-muted-foreground/60 hover:text-muted-foreground transition-colors"
              title="Reset to default (32px)"
            >
              <RotateCcw className="size-3.5" />
            </button>
          </div>

          {/* Visual blur preview */}
          <div className="flex gap-3 items-end">
            <div className="flex-1 space-y-1">
              <span className="text-[10px] text-muted-foreground">Glass</span>
              <div
                className="h-8 rounded-lg bg-card/40 border border-border/20"
                style={{ backdropFilter: `blur(${blurStrength}px)` }}
              />
            </div>
            <div className="flex-1 space-y-1">
              <span className="text-[10px] text-muted-foreground">Heavy</span>
              <div
                className="h-10 rounded-lg bg-card/55 border border-border/20"
                style={{ backdropFilter: `blur(${Math.min(100, Math.round(blurStrength * 1.5))}px)` }}
              />
            </div>
            <div className="flex-1 space-y-1">
              <span className="text-[10px] text-muted-foreground">Backdrop</span>
              <div
                className="h-6 rounded-lg bg-card/30 border border-border/20"
                style={{ backdropFilter: `blur(${Math.round(blurStrength * 0.5)}px)` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ── Preview ── */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Preview</p>
        </div>
        <Card className="glass p-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            How the accent colour appears in the UI:
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1">
              <Check className="size-3.5" />
              Primary Button
            </Button>
            <Button size="sm" variant="outline" className="gap-1">
              <ExternalLink className="size-3.5" />
              Secondary
            </Button>
            <Badge variant="default">Connected</Badge>
            <Badge variant="outline">Available</Badge>
          </div>
          <div className="h-1 rounded-full bg-primary/20" />
          <div className="flex gap-2">
            <div className="h-8 w-16 rounded-lg bg-primary/10 border border-primary/30" />
            <div className="h-8 w-24 rounded-lg bg-primary/8 border border-primary/20" />
            <div className="h-8 w-20 rounded-lg bg-primary/5 border border-primary/10" />
          </div>
        </Card>
      </div>

      {saving && (
        <p className="text-[10px] text-muted-foreground text-center">Saving...</p>
      )}
    </div>
  )
}
