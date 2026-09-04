import { useEffect, useMemo, useState } from "react"
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock3,
  ExternalLink,
  MessageSquare,
  Monitor,
  Moon,
  Paintbrush,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  X,
} from "lucide-react"
import { Card } from "../ui/card"
import { Button } from "../ui/button"
import { useThemeSettings } from "../theme/ThemeProvider"
import {
  ACCENT_PRESETS,
  BLUR_LAYERS,
  DEFAULT_BLUR_STRENGTH,
  DEFAULT_CA_DIRECTION,
  DEFAULT_CA_STRENGTH,
  FONT_OPTIONS,
  effectiveBlurPx,
  getAccentName,
  getFontStack,
  getNextTimeTransition,
  hexToOklch,
  oklchToHex,
  type BlurOverrides,
  type BlurSurface,
  type CaDirection,
  type ColorMode,
  type FontKey,
  type FontSettings,
  type ThemeMode,
} from "../../lib/theme"

interface AppearanceTabProps {
  onClose: () => void
}

const modeOptions: Array<{
  mode: ColorMode
  title: string
  description: string
  icon: typeof Palette
}> = [
  {
    mode: "static",
    title: "Static",
    description: "Always use the selected base colour",
    icon: Palette,
  },
  {
    mode: "time",
    title: "Time of day",
    description: "Cycle every three hours using your browser's local time",
    icon: Sun,
  },
  {
    mode: "message_count",
    title: "Completed responses",
    description: "Change after each completed assistant response, resetting per conversation",
    icon: MessageSquare,
  },
]

function selectedClass(selected: boolean): string {
  return selected
    ? "border-primary/50 bg-primary/10 text-foreground shadow-sm"
    : "border-border/30 text-muted-foreground hover:border-border/60 hover:bg-card/60"
}

export default function AppearanceTab(_props: AppearanceTabProps) {
  const {
    theme,
    isDark,
    baseAccent,
    effectiveAccent,
    colorMode,
    customColours,
    blurStrength,
    blurOverrides,
    caStrength,
    caDirection,
    fonts,
    reducedMotion,
    messageCount,
    saveState,
    saveError,
    setTheme,
    setBaseAccent,
    setColourMode,
    setCustomColours,
    setBlurStrength,
    setBlurOverrides,
    previewBlur,
    setCaStrength,
    previewCaStrength,
    setCaDirection,
    previewCaDirection,
    setFont,
    setReducedMotion,
    resetAppearance,
    retryLastSave,
  } = useThemeSettings()

  const [pickerHex, setPickerHex] = useState(() => oklchToHex(baseAccent))
  const [blurDraft, setBlurDraft] = useState(blurStrength)
  const [blurDirty, setBlurDirty] = useState(false)
  const [overrideDraft, setOverrideDraft] = useState<BlurOverrides>(blurOverrides)
  const [overrideDirty, setOverrideDirty] = useState(false)
  const [caDraft, setCaDraft] = useState(caStrength)
  const [caDirty, setCaDirty] = useState(false)
  const [caDirDraft, setCaDirDraft] = useState<CaDirection>(caDirection)
  const [caDirDirty, setCaDirDirty] = useState(false)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    setPickerHex(oklchToHex(baseAccent))
  }, [baseAccent])

  useEffect(() => {
    if (!blurDirty) setBlurDraft(blurStrength)
  }, [blurStrength, blurDirty])

  useEffect(() => {
    if (!overrideDirty) setOverrideDraft(blurOverrides)
  }, [blurOverrides, overrideDirty])

  useEffect(() => {
    if (!caDirty) setCaDraft(caStrength)
  }, [caStrength, caDirty])

  useEffect(() => {
    if (!caDirDirty) setCaDirDraft(caDirection)
  }, [caDirection, caDirDirty])

  useEffect(() => {
    if (colorMode !== "time") return
    const interval = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(interval)
  }, [colorMode])

  useEffect(() => {
    if (!blurDirty && !overrideDirty) return
    const timer = window.setTimeout(() => {
      setBlurStrength(blurDraft)
      setBlurOverrides(overrideDraft)
      setBlurDirty(false)
      setOverrideDirty(false)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [blurDirty, overrideDirty, blurDraft, overrideDraft, setBlurStrength, setBlurOverrides])

  useEffect(() => {
    if (!caDirty) return
    const timer = window.setTimeout(() => {
      setCaStrength(caDraft)
      setCaDirty(false)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [caDirty, caDraft, setCaStrength])

  useEffect(() => {
    if (!caDirDirty) return
    const timer = window.setTimeout(() => {
      setCaDirection(caDirDraft)
      setCaDirDirty(false)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [caDirDirty, caDirDraft, setCaDirection])

  const timeUntilChange = useMemo(() => getNextTimeTransition(now), [now])
  const timeDescription = colorMode === "time"
    ? `Current colour is based on local time. Changes again in approximately ${timeUntilChange.hours > 0 ? `${timeUntilChange.hours}h ` : ""}${timeUntilChange.minutes}m.`
    : ""
  const handlePickerChange = (hex: string) => {
    setPickerHex(hex)
    setBaseAccent(hexToOklch(hex))
  }

  const handleSaveCustomColour = () => {
    const oklch = hexToOklch(pickerHex)
    if (!customColours.includes(oklch)) setCustomColours([...customColours, oklch])
    setBaseAccent(oklch)
  }

  const handleRemoveCustomColour = (oklch: string) => {
    setCustomColours(customColours.filter((colour) => colour !== oklch))
  }

  const handleBlurChange = (value: number) => {
    const clamped = Math.min(100, Math.max(0, value))
    setBlurDraft(clamped)
    setBlurDirty(true)
    previewBlur(clamped, overrideDraft)
  }

  const handleBlurReset = () => {
    setBlurDraft(DEFAULT_BLUR_STRENGTH)
    setBlurDirty(false)
    setBlurStrength(DEFAULT_BLUR_STRENGTH)
    setOverrideDraft({})
    setOverrideDirty(false)
    setBlurOverrides({})
    previewBlur(DEFAULT_BLUR_STRENGTH, {})
  }

  const handleOverrideChange = (surface: BlurSurface, value: number) => {
    const clamped = Math.min(100, Math.max(0, value))
    const next = { ...overrideDraft, [surface]: clamped }
    setOverrideDraft(next)
    setOverrideDirty(true)
    previewBlur(blurDraft, next)
  }

  const handleOverrideReset = (surface: BlurSurface) => {
    const next = { ...overrideDraft }
    delete next[surface]
    setOverrideDraft(next)
    setOverrideDirty(true)
    previewBlur(blurDraft, next)
  }

  const handleCaChange = (value: number) => {
    const clamped = Math.min(100, Math.max(0, value))
    setCaDraft(clamped)
    setCaDirty(true)
    previewCaStrength(clamped)
  }

  const handleCaDirectionChange = (direction: CaDirection) => {
    setCaDirDraft(direction)
    setCaDirDirty(true)
    previewCaDirection(direction)
  }

  const handleCaReset = () => {
    setCaDraft(DEFAULT_CA_STRENGTH)
    setCaDirty(false)
    setCaStrength(DEFAULT_CA_STRENGTH)
    setCaDirDraft(DEFAULT_CA_DIRECTION)
    setCaDirDirty(false)
    setCaDirection(DEFAULT_CA_DIRECTION)
  }

  const handleReset = () => {
    if (window.confirm("Reset theme, colours, blur, and font settings to their defaults?")) {
      resetAppearance()
    }
  }

  const renderSwatch = (colour: string, label: string, index?: number) => (
    <div key={`${label}-${colour}`} className="group relative">
      <button
        type="button"
        onClick={() => {
          setPickerHex(oklchToHex(colour))
          setBaseAccent(colour)
        }}
        aria-label={`Use ${label} as the base colour`}
        aria-pressed={baseAccent === colour}
        title={`${label}: ${oklchToHex(colour)}`}
        className={`flex size-11 items-center justify-center rounded-full border transition-[border-color,box-shadow,transform] ${baseAccent === colour ? "border-primary ring-2 ring-primary/40 ring-offset-2 ring-offset-background" : "border-border/40 hover:scale-[1.04]"}`}
      >
        <span className="size-8 rounded-full shadow-inner" style={{ background: `oklch(${colour})` }} />
      </button>
      {index !== undefined && (
        <button
          type="button"
          onClick={() => handleRemoveCustomColour(colour)}
          aria-label={`Remove ${label}`}
          title={`Remove ${label}`}
          className="absolute -right-1 -top-1 hidden size-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground group-hover:flex"
        >
          <X className="size-2.5" />
        </button>
      )}
    </div>
  )

  const saveStatus = saveState === "saving"
    ? { icon: <RotateCcw className="size-3 animate-spin" />, text: "Saving", className: "text-muted-foreground" }
    : saveState === "error"
      ? { icon: <AlertCircle className="size-3" />, text: "Save failed", className: "text-destructive" }
      : saveState === "saved"
        ? { icon: <CheckCircle2 className="size-3" />, text: "Saved", className: "text-emerald-500" }
        : null

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-4">
      {/* Theme */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary"><Paintbrush className="size-4" /></div>
          <div>
            <h2 className="text-sm font-semibold">Theme</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Choose the base appearance. System follows your operating system.</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["dark", "light", "system"] as ThemeMode[]).map((value) => {
            const Icon = value === "dark" ? Moon : value === "light" ? Sun : Monitor
            return (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                aria-pressed={theme === value}
                className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs transition-colors ${selectedClass(theme === value)}`}
              >
                <Icon className="size-4" />
                <span className="capitalize">{value}</span>
              </button>
            )
          })}
        </div>
        <label className="mt-3 flex cursor-pointer items-center justify-between rounded-lg border border-border/25 bg-background/20 px-3 py-2.5">
          <span>
            <span className="block text-xs font-medium">Reduce motion</span>
            <span className="block text-[11px] text-muted-foreground">Minimise animated transitions and decorative effects.</span>
          </span>
          <input
            type="checkbox"
            checked={reducedMotion}
            onChange={(event) => setReducedMotion(event.target.checked)}
            aria-label="Reduce motion"
            className="size-4 accent-primary"
          />
        </label>
        <p className="mt-3 text-[11px] text-muted-foreground/70">
          The header toggle switches directly between light and dark. System remains available here when you want it.
        </p>
      </Card>

      {/* Accent */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary"><Palette className="size-4" /></div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Accent colour</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Vivid colours are gamut-mapped before display, so saturated accents do not turn pastel or muddy.</p>
          </div>
          <div className="size-8 shrink-0 rounded-full border border-border/40" style={{ background: `oklch(${effectiveAccent})` }} aria-hidden="true" />
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg border border-border/20 bg-background/20 p-3 text-xs sm:grid-cols-3">
          <div><span className="block text-[10px] uppercase tracking-wider text-muted-foreground/60">Base colour</span><strong>{getAccentName(baseAccent)}</strong></div>
          <div><span className="block text-[10px] uppercase tracking-wider text-muted-foreground/60">Current colour</span><strong>{getAccentName(effectiveAccent)}</strong></div>
          <div className="col-span-2 sm:col-span-1"><span className="block text-[10px] uppercase tracking-wider text-muted-foreground/60">Theme</span><strong>{isDark ? "Dark" : "Light"}</strong></div>
        </div>
        <p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">Presets</p>
        <div className="flex flex-wrap gap-3">
          {ACCENT_PRESETS.map((preset) => renderSwatch(preset.oklch, preset.name))}
        </div>
        <div className="mt-4 rounded-xl border border-border/25 bg-background/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium">Custom colour</p>
              <p className="text-[11px] text-muted-foreground">Pick a colour, preview it immediately, then save it for dynamic modes.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted-foreground">{pickerHex.toUpperCase()}</span>
              <input
                type="color"
                value={pickerHex}
                onChange={(event) => handlePickerChange(event.target.value)}
                aria-label="Choose a custom accent colour"
                className="size-9 cursor-pointer rounded-lg border border-border/40 bg-transparent p-0.5"
              />
              <Button type="button" size="sm" variant="outline" className="h-8 gap-1 text-[11px]" onClick={handleSaveCustomColour}>
                <Plus className="size-3" /> Save
              </Button>
            </div>
          </div>
          {customColours.length > 0 && (
            <div className="mt-3 border-t border-border/20 pt-3">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">Saved colours</p>
              <div className="flex flex-wrap gap-3">
                {customColours.map((colour, index) => renderSwatch(colour, `Saved colour ${index + 1}`, index))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Colour behaviour */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary"><Sparkles className="size-4" /></div>
          <div>
            <h2 className="text-sm font-semibold">Colour behaviour</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Dynamic modes change the current colour only. Your base colour remains saved separately.</p>
          </div>
        </div>
        <div className="space-y-2">
          {modeOptions.map(({ mode, title, description, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              onClick={() => setColourMode(mode)}
              aria-pressed={colorMode === mode}
              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors ${selectedClass(colorMode === mode)}`}
            >
              <Icon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1"><strong className="block text-xs">{title}</strong><span className="block text-[11px] text-muted-foreground">{description}</span></span>
              {colorMode === mode && <Check className="size-3.5 shrink-0 text-primary" />}
            </button>
          ))}
        </div>
        {colorMode === "time" && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-[11px] text-muted-foreground">
            <Clock3 className="size-3.5 shrink-0 text-primary" /> {timeDescription}
          </div>
        )}
        {colorMode === "message_count" && (
          <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-[11px] text-muted-foreground">
            <strong className="text-foreground">{messageCount}</strong> completed assistant response{messageCount === 1 ? "" : "s"} in this conversation. The palette uses {customColours.length > 0 ? "your saved colours" : "the preset colours"}, starting with the first colour in a new conversation.
          </div>
        )}
        {colorMode !== "static" && (
          <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground/70">
            <div className="size-3 rounded-full" style={{ background: `oklch(${effectiveAccent})` }} /> Base: {getAccentName(baseAccent)} · Current: {getAccentName(effectiveAccent)}
          </div>
        )}
      </Card>

      {/* Fonts */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary"><Type className="size-4" /></div>
          <div>
            <h2 className="text-sm font-semibold">Fonts</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Choose the typeface for the interface, chat messages, and reasoning separately.</p>
          </div>
        </div>
        <div className="space-y-3">
          {([
            ["ui", "Interface font", "Buttons, headings, menus, and labels"],
            ["message", "Message font", "User and assistant response text"],
            ["reasoning", "Reasoning font", "Thinking disclosure text"],
          ] as Array<[keyof FontSettings, string, string]>).map(([role, label, description]) => (
            <label key={role} className="block">
              <span className="mb-1 block text-xs font-medium">{label}</span>
              <span className="mb-1.5 block text-[11px] text-muted-foreground">{description}</span>
              <select
                value={fonts[role]}
                onChange={(event) => setFont(role, event.target.value as FontKey)}
                className="w-full rounded-lg border border-border/30 bg-background/50 px-3 py-2 text-xs text-foreground outline-none focus:border-primary/60"
              >
                {FONT_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}
              </select>
            </label>
          ))}
        </div>
        <div className="mt-4 rounded-lg border border-border/20 bg-background/30 p-3">
          <p className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground/60">Preview</p>
          <p className="text-sm" style={{ fontFamily: getFontStack(fonts.message) }}>Message text: readable at a glance.</p>
          <p className="mt-1 text-xs text-muted-foreground" style={{ fontFamily: getFontStack(fonts.reasoning) }}>Reasoning text: compact, but still comfortable to scan.</p>
        </div>
      </Card>

      {/* Glass effects */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary"><SlidersHorizontal className="size-4" /></div>
          <div>
            <h2 className="text-sm font-semibold">Glass effects</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Adjust native blur across glass surfaces. The master value scales every layer left on auto; each layer can be tuned individually below. Changes preview immediately and save after a short pause.</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={blurDraft}
            onChange={(event) => handleBlurChange(Number(event.target.value))}
            aria-label="Glass blur strength"
            aria-valuetext={`${blurDraft} pixels`}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-border/50 accent-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
          />
          <span className="w-12 text-right font-mono text-xs text-muted-foreground">{blurDraft}px</span>
          <button type="button" onClick={handleBlurReset} aria-label="Reset blur to 32 pixels" title="Reset blur" className="text-muted-foreground/60 hover:text-foreground"><RotateCcw className="size-3.5" /></button>
        </div>
        <div className="mt-3 space-y-2">
          {BLUR_LAYERS.map((layer) => {
            const effective = effectiveBlurPx(layer.key, blurDraft, overrideDraft)
            const overridden = overrideDraft[layer.key] !== undefined
            return (
              <div key={layer.key} className="rounded-md border border-border/20 bg-background/30 px-2 py-1.5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs text-foreground/90">{layer.label}</span>
                  <span className={`text-[10px] ${overridden ? "text-primary" : "text-muted-foreground/60"}`}>
                    {overridden ? "custom ·" : "auto ·"} {effective}px
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={effective}
                    onChange={(event) => handleOverrideChange(layer.key, Number(event.target.value))}
                    aria-label={`${layer.label} blur`}
                    aria-valuetext={`${effective} pixels ${overridden ? "(custom)" : "(auto)"}`}
                    className={`h-1 flex-1 cursor-pointer appearance-none rounded-full bg-border/60 accent-primary [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary ${overridden ? "" : "opacity-75"}`}
                  />
                  <button
                    type="button"
                    onClick={() => handleOverrideReset(layer.key)}
                    aria-label={`Reset ${layer.label} to auto`}
                    title={overridden ? "Reset to auto" : "Follows the main blur strength"}
                    className={overridden ? "text-foreground/70 hover:text-foreground" : "text-muted-foreground/30"}
                  >
                    <RotateCcw className="size-3" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
        <div className="mt-3 mb-1 flex items-center justify-between">
          <span className="text-xs font-medium">Chromatic aberration</span>
          <span className={`text-[10px] ${caDraft > 0 ? "text-primary" : "text-muted-foreground/60"}`}>
            {caDraft > 0 ? `${caDraft}%` : "off"}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={caDraft}
            onChange={(event) => handleCaChange(Number(event.target.value))}
            aria-label="Chromatic aberration strength"
            aria-valuetext={caDraft > 0 ? `${caDraft} percent` : "off"}
            className={`h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-border/50 accent-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary ${caDraft > 0 ? "" : "opacity-60"}`}
          />
          <button type="button" onClick={handleCaReset} aria-label="Reset chromatic aberration to default" title="Reset to default (50)" className={caDraft > 0 ? "text-muted-foreground/60 hover:text-foreground" : "text-muted-foreground/25"}><RotateCcw className="size-3.5" /></button>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground/60">Split</span>
          <div className="flex overflow-hidden rounded-md border border-border/30">
            {(["horizontal", "vertical", "both"] as CaDirection[]).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => handleCaDirectionChange(dir)}
                aria-pressed={caDirDraft === dir}
                className={`px-2 py-1 text-[10px] capitalize transition-colors ${
                  caDirDraft === dir ? "bg-primary/15 text-primary" : "bg-transparent text-muted-foreground/60 hover:text-foreground"
                }`}
              >
                {dir}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground/50">Horizontal = red/cyan on sides · Vertical = cyan top, yellow bottom · Both = diagonal red/cyan in corners</p>
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground/60">Colour fringe on glass edges. Keep low or off for sharp colour edges.</p>
        <div className="relative mt-4 min-h-[150px] overflow-hidden rounded-xl border border-border/30 bg-gradient-to-br from-primary/20 via-background to-secondary/20 p-3">
          <div className="absolute -left-8 -top-8 size-28 rounded-full bg-primary/30 blur-2xl" />
          <div className="absolute -bottom-10 right-4 size-32 rounded-full bg-secondary/40 blur-2xl" />
          <div className="relative flex gap-2">
            <div className="w-20 shrink-0 rounded-lg border border-border/30 bg-card/40 p-2" style={{ backdropFilter: `blur(${effectiveBlurPx("glass", blurDraft, overrideDraft)}px)` }}>
              <div className="mb-2 h-2 w-10 rounded bg-primary/60" />
              <div className="space-y-1.5"><div className="h-2 rounded bg-foreground/10" /><div className="h-2 rounded bg-primary/20" /><div className="h-2 rounded bg-foreground/10" /></div>
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="w-fit rounded-xl rounded-bl-sm border border-border/30 bg-card/50 px-3 py-2 text-[10px] text-foreground/80" style={{ backdropFilter: `blur(${effectiveBlurPx("glass", blurDraft, overrideDraft)}px)` }}>A real surface preview, not an empty rectangle.</div>
              <div className="ml-auto w-2/3 rounded-xl rounded-br-sm bg-primary px-3 py-2 text-[10px] text-primary-foreground shadow-[0_0_18px_var(--glow-primary)]">Accent button and message</div>
              <div className="relative rounded-xl border border-border/40 bg-card/45 px-3 py-2 text-[10px] text-muted-foreground" style={{ backdropFilter: `blur(${effectiveBlurPx("glass_input", blurDraft, overrideDraft)}px)` }}>
                <span>Message input preview</span><span className="absolute right-2 top-1/2 size-3 -translate-y-1/2 rounded-full bg-primary" />
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Reset and save status */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/25 bg-card/20 px-3 py-2">
        <button type="button" onClick={handleReset} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><RotateCcw className="size-3.5" /> Reset appearance</button>
        {saveStatus && (
          <div className={`flex items-center gap-1.5 text-[11px] ${saveStatus.className}`} role="status" aria-live="polite">
            {saveStatus.icon} {saveStatus.text}
            {saveState === "error" && <button type="button" onClick={retryLastSave} className="ml-1 underline underline-offset-2">Retry</button>}
          </div>
        )}
      </div>
      {saveError && <p className="text-right text-[11px] text-destructive">{saveError}</p>}
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground/60"><ExternalLink className="size-3" /> Google Sans is loaded from Google Fonts and falls back to Inter when unavailable.</div>
    </div>
  )
}
