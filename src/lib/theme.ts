export type ThemeMode = "dark" | "light" | "system"
export type ColorMode = "static" | "time" | "message_count"
export type FontKey = "inter" | "google_sans" | "system" | "jetbrains_mono"

export interface FontSettings {
  ui: FontKey
  message: FontKey
  reasoning: FontKey
}

export const DEFAULT_ACCENT = "0.62 0.18 145"
export const DEFAULT_BLUR_STRENGTH = 32
export const DEFAULT_FONT_SETTINGS: FontSettings = {
  ui: "inter",
  message: "inter",
  reasoning: "inter",
}

export const FONT_OPTIONS: Array<{ key: FontKey; name: string; description: string }> = [
  { key: "inter", name: "Inter", description: "Neutral, compact, and used by default" },
  { key: "google_sans", name: "Google Sans", description: "Rounded and open, from Google Fonts" },
  { key: "system", name: "System UI", description: "Use the operating system's interface font" },
  { key: "jetbrains_mono", name: "JetBrains Mono", description: "Monospaced, useful for reasoning or dense text" },
]

const FONT_STACKS: Record<FontKey, string> = {
  inter: 'Inter, ui-sans-serif, system-ui, sans-serif',
  google_sans: '"Google Sans", Inter, ui-sans-serif, system-ui, sans-serif',
  system: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  jetbrains_mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
}

export const ACCENT_PRESETS = [
  { name: "Green", oklch: DEFAULT_ACCENT },
  { name: "Teal", oklch: "0.62 0.14 185" },
  { name: "Blue", oklch: "0.62 0.16 250" },
  { name: "Purple", oklch: "0.62 0.16 285" },
  { name: "Pink", oklch: "0.64 0.16 340" },
  { name: "Red", oklch: "0.60 0.19 28" },
  { name: "Orange", oklch: "0.67 0.17 55" },
  { name: "Amber", oklch: "0.72 0.16 85" },
]

function rootElement(): HTMLElement {
  return document.documentElement
}

function normaliseHex(hex: string): string | null {
  const raw = hex.trim().replace(/^#/, "")
  if (/^[\da-f]{3}$/i.test(raw)) {
    return `#${raw.split("").map((channel) => channel + channel).join("")}`.toLowerCase()
  }
  if (/^[\da-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`
  return null
}

function parseOklch(value: string): { L: number; C: number; H: number } | null {
  if (typeof value !== "string") return null
  let text = value.trim()
  if (text.toLowerCase().startsWith("oklch(") && text.endsWith(")")) {
    text = text.slice(6, -1).trim()
  }
  const parts = text.split(/[\s,]+/).filter(Boolean)
  if (parts.length !== 3) return null
  const L = Number.parseFloat(parts[0])
  const C = Number.parseFloat(parts[1])
  const H = Number.parseFloat(parts[2].replace(/deg$/, ""))
  if (![L, C, H].every(Number.isFinite) || L < 0 || L > 1 || C < 0 || C > 0.5) return null
  return { L, C, H }
}

export function isValidOklch(value: string): boolean {
  return Boolean(parseOklch(value))
}

function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
}

function linearToSrgb(channel: number): number {
  const safe = Math.max(0, channel)
  return safe <= 0.0031308 ? 12.92 * safe : 1.055 * Math.pow(safe, 1 / 2.4) - 0.055
}

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const hue = H * (Math.PI / 180)
  const a = C * Math.cos(hue)
  const b = C * Math.sin(hue)

  // OKLab -> LMS -> linear sRGB.
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}

function isInSrgbGamut(rgb: [number, number, number]): boolean {
  return rgb.every((channel) => channel >= -0.00001 && channel <= 1.00001)
}

/** Convert a hex colour string to the compact OKLCH representation we persist. */
export function hexToOklch(hex: string): string {
  const normalised = normaliseHex(hex) || "#22c55e"
  const r = srgbToLinear(Number.parseInt(normalised.slice(1, 3), 16) / 255)
  const g = srgbToLinear(Number.parseInt(normalised.slice(3, 5), 16) / 255)
  const b = srgbToLinear(Number.parseInt(normalised.slice(5, 7), 16) / 255)

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
  const b_ = 0.0259040371 * l_ - 0.7827717662 * m_ + 0.8081957660 * s_
  const C = Math.sqrt(a * a + b_ * b_)
  const H = ((Math.atan2(b_, a) * (180 / Math.PI)) % 360 + 360) % 360

  return `${L.toFixed(4)} ${C.toFixed(4)} ${H.toFixed(4)}`
}

/**
 * Convert OKLCH to hex using chroma reduction rather than clipping each RGB
 * channel independently. This preserves hue and lightness much better for
 * saturated presets and custom colours.
 */
export function oklchToHex(oklch: string): string {
  const parsed = parseOklch(oklch)
  if (!parsed) return "#888888"
  const { L, H } = parsed
  let chroma = parsed.C
  let rgb = oklchToLinearRgb(L, chroma, H)

  if (!isInSrgbGamut(rgb)) {
    let low = 0
    let high = chroma
    for (let i = 0; i < 24; i += 1) {
      const middle = (low + high) / 2
      const candidate = oklchToLinearRgb(L, middle, H)
      if (isInSrgbGamut(candidate)) {
        low = middle
        rgb = candidate
      } else {
        high = middle
      }
    }
    chroma = low
    rgb = oklchToLinearRgb(L, chroma, H)
  }

  const toHex = (channel: number) => Math.round(Math.max(0, Math.min(1, linearToSrgb(channel))) * 255)
    .toString(16)
    .padStart(2, "0")
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`
}

function relativeLuminance(hex: string): number {
  const normalised = normaliseHex(hex) || "#888888"
  const channels = [0, 2, 4].map((offset) => srgbToLinear(Number.parseInt(normalised.slice(1 + offset, 3 + offset), 16) / 255))
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrastRatio(foreground: string, background: string): number {
  const light = Math.max(relativeLuminance(foreground), relativeLuminance(background))
  const dark = Math.min(relativeLuminance(foreground), relativeLuminance(background))
  return (light + 0.05) / (dark + 0.05)
}

function readableForeground(oklch: string): string {
  const background = oklchToHex(oklch)
  return contrastRatio("#000000", background) >= contrastRatio("#ffffff", background)
    ? "oklch(0 0 0)"
    : "oklch(1 0 0)"
}

/**
 * Pick black or white text that stays readable on `accent` tinted at
 * `percentage` over the theme background. readableForeground() answers for the
 * full accent fill (primary buttons); tinted surfaces such as --secondary are
 * far darker in dark mode, so their foreground must be derived from the
 * rendered tint rather than from the accent alone.
 */
function readableForegroundOnMixed(accent: string, percentage: number): string {
  const accentParsed = parseOklch(accent)
  const backgroundValue = getComputedStyle(rootElement()).getPropertyValue("--background").trim()
  const backgroundParsed = parseOklch(backgroundValue)
  if (!accentParsed || !backgroundParsed) return readableForeground(accent)

  const accentLinear = oklchToLinearRgb(accentParsed.L, accentParsed.C, accentParsed.H)
  const backgroundLinear = oklchToLinearRgb(backgroundParsed.L, backgroundParsed.C, backgroundParsed.H)
  const weight = percentage / 100
  // color-mix(in srgb, ...) blends gamma-encoded channels, so mirror that here.
  const mixedHex = accentLinear
    .map((channel, index) => {
      const accentSrgb = linearToSrgb(Math.max(0, channel))
      const backgroundSrgb = linearToSrgb(Math.max(0, backgroundLinear[index]))
      return weight * accentSrgb + (1 - weight) * backgroundSrgb
    })
    .map((channel) => Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, "0"))
    .join("")
  const mixed = `#${mixedHex}`
  return contrastRatio("#000000", mixed) >= contrastRatio("#ffffff", mixed)
    ? "oklch(0 0 0)"
    : "oklch(1 0 0)"
}

/**
 * Derive an accent shade that passes as TEXT on the theme background (accent
 * chips, icon tints, inline labels). Full-strength accents land around 3:1 on
 * the light background, so the shade is stepped darker (light mode) or
 * brighter (dark mode) until it reaches `target` contrast. Hue is preserved.
 */
function readableAccentText(accent: string, target: number): string {
  const parsed = parseOklch(accent)
  if (!parsed) return accent
  const backgroundValue = getComputedStyle(rootElement()).getPropertyValue("--background").trim()
  const backgroundParsed = parseOklch(backgroundValue)
  if (!backgroundParsed) return accent

  const backgroundHex = oklchToHex(`${backgroundParsed.L} ${backgroundParsed.C} ${backgroundParsed.H}`)
  let L = parsed.L
  if (contrastRatio(oklchToHex(`${L} ${parsed.C} ${parsed.H}`), backgroundHex) >= target) {
    return `${round3(L)} ${round3(parsed.C)} ${round3(parsed.H)}`
  }
  // Move away from the background lightness until the target is met.
  const direction = L < backgroundParsed.L ? -1 : 1
  let bestL = L
  for (let step = 0; step < 18; step += 1) {
    L += direction * 0.02
    if (L <= 0.05 || L >= 0.99) break
    bestL = L
    if (contrastRatio(oklchToHex(`${L} ${parsed.C} ${parsed.H}`), backgroundHex) >= target) break
  }
  return `${round3(bestL)} ${round3(parsed.C)} ${round3(parsed.H)}`
}

function round3(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

function mixedColour(accent: string, percentage: number, base: string): string {
  return `color-mix(in srgb, ${accent} ${percentage}%, ${base})`
}

/** Get a hex approximation from the computed --primary CSS value. */
export function getCurrentAccentHex(): string {
  const value = getComputedStyle(rootElement()).getPropertyValue("--primary").trim()
  const match = value.match(/oklch\(([^)]+)\)/) || value.match(/^([\d.]+\s+[\d.]+\s+[\d.]+)/)
  return match ? oklchToHex(match[1]) : "#22c55e"
}

// ── Blur and font application ──────────────────────────────────────────────

export type BlurSurface = "glass" | "glass_heavy" | "backdrop" | "glass_input"
export type BlurOverrides = { [K in BlurSurface]?: number }

export const DEFAULT_CA_STRENGTH = 50
export const MAX_CA_STRENGTH = 100
export type CaDirection = "horizontal" | "vertical" | "both"
export const DEFAULT_CA_DIRECTION: CaDirection = "horizontal"
/**
 * Max chromatic-aberration offset in px at strength 100.
 * Strength 50 equals the historical "100" (1.6px); 100 is therefore double.
 */
export const CA_MAX_OFFSET = 3.2

export const BLUR_LAYERS: ReadonlyArray<{
  key: BlurSurface
  label: string
  description: string
  variable: string
  ratio: number
}> = [
  { key: "glass", label: "Glass panels", description: "Cards and standard surfaces", variable: "--blur-glass", ratio: 1 },
  { key: "glass_heavy", label: "Heavy glass", description: "Modals, dialogs and the settings overlay", variable: "--blur-glass-heavy", ratio: 1.5 },
  { key: "backdrop", label: "Compact popovers", description: "Menus and small overlay surfaces", variable: "--blur-backdrop", ratio: 0.5 },
  { key: "glass_input", label: "Message input", description: "The composer's glass panel", variable: "--blur-glass-input", ratio: 0.56 },
]

export function clampBlurPx(value: number): number {
  return Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)))
}

const BLUR_SURFACE_KEYS: readonly BlurSurface[] = ["glass", "glass_heavy", "backdrop", "glass_input"]

/** Parse an untrusted blur_overrides payload into per-surface pixel values (0-100). */
export function normaliseBlurOverrides(value: unknown): BlurOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const source = value as Record<string, unknown>
  const out: BlurOverrides = {}
  for (const key of BLUR_SURFACE_KEYS) {
    const raw = source[key]
    if (typeof raw === "number" && Number.isFinite(raw)) out[key] = clampBlurPx(raw)
  }
  return out
}

/** Effective pixel blur for one surface: an explicit override wins, otherwise master × ratio. */
export function effectiveBlurPx(key: BlurSurface, master: number, overrides: BlurOverrides = {}): number {
  const override = overrides[key]
  if (override !== undefined && Number.isFinite(override)) return clampBlurPx(override)
  const layer = BLUR_LAYERS.find((candidate) => candidate.key === key)
  return clampBlurPx(master * (layer?.ratio ?? 1))
}

export function applyBlurStrength(px: number, overrides: BlurOverrides = {}): void {
  const master = Math.min(100, Math.max(0, Number.isFinite(px) ? px : DEFAULT_BLUR_STRENGTH))
  const root = rootElement()
  const performanceScale = root.dataset.performance === "lite" ? 0.65 : 1
  for (const layer of BLUR_LAYERS) {
    const effective = effectiveBlurPx(layer.key, master, overrides)
    root.style.setProperty(layer.variable, `${Math.round(effective * performanceScale)}px`)
  }
}

export function resetBlurStrength(): void {
  const root = rootElement()
  for (const layer of BLUR_LAYERS) {
    root.style.removeProperty(layer.variable)
  }
}

/**
 * Enable/disable the chromatic-aberration backdrop stage and set its magnitude.
 * Strength 0 removes the `refractive-ca` class (pure native blur). The SVG
 * filter in index.html carries `data-ca` multipliers on its feOffset elements
 * (e.g. red +1, blue −1); each offset is set to strength × CA_MAX_OFFSET × multiplier.
 * `direction` selects the split axis: `horizontal` shifts red left / blue
 * right (classic side fringe), `vertical` shifts red down / blue up giving a
 * cyan top / yellow bottom fringe, `both` shifts both axes at once giving a
 * diagonal red-cyan fringe in opposing corners.
 */
export function applyCaStrength(strength: number, direction: CaDirection = "horizontal"): void {
  const clamped = Math.max(0, Math.min(MAX_CA_STRENGTH, Number.isFinite(strength) ? strength : DEFAULT_CA_STRENGTH))
  const root = rootElement()
  root.classList.toggle("refractive-ca", clamped > 0)
  const offset = (clamped / MAX_CA_STRENGTH) * CA_MAX_OFFSET
  const filter = document.getElementById("ca-backdrop")
  if (!filter) return
  const nodes = Array.from(filter.querySelectorAll<SVGFEOffsetElement>("feOffset"))
  for (const node of nodes) {
    const multiplier = Number(node.getAttribute("data-ca") ?? 0)
    if (!Number.isFinite(multiplier)) continue
    const value = (offset * multiplier).toFixed(2)
    if (direction === "vertical") {
      node.setAttribute("dx", "0")
      node.setAttribute("dy", value)
    } else if (direction === "both") {
      node.setAttribute("dx", value)
      node.setAttribute("dy", value)
    } else {
      node.setAttribute("dx", value)
      node.setAttribute("dy", "0")
    }
  }
}

export function resetCaStrength(): void {
  applyCaStrength(DEFAULT_CA_STRENGTH)
}

export function applyFontSettings(fonts: FontSettings): void {
  const root = rootElement()
  root.style.setProperty("--font-sans", FONT_STACKS[fonts.ui] || FONT_STACKS.inter)
  root.style.setProperty("--font-message", FONT_STACKS[fonts.message] || FONT_STACKS.inter)
  root.style.setProperty("--font-reasoning", FONT_STACKS[fonts.reasoning] || FONT_STACKS.inter)
}

export function getFontStack(font: FontKey): string {
  return FONT_STACKS[font] || FONT_STACKS.inter
}

// ── Dynamic colour helpers ──────────────────────────────────────────────────

export function getPalette(customColours: string[] = []): string[] {
  const validCustom = customColours.filter((colour) => Boolean(parseOklch(colour)))
  return validCustom.length > 0 ? validCustom : ACCENT_PRESETS.map((preset) => preset.oklch)
}

export function getTimeOfDayColour(hour: number, palette: string[] = getPalette()): string {
  const safePalette = palette.length > 0 ? palette : [DEFAULT_ACCENT]
  const index = Math.floor(((hour % 24) + 24) % 24 / 3) % safePalette.length
  return safePalette[index]
}

export function getRandomPresetColour(): string {
  return ACCENT_PRESETS[Math.floor(Math.random() * ACCENT_PRESETS.length)].oklch
}

export function getNextTimeTransition(now = new Date()): { hours: number; minutes: number } {
  const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes()
  const nextBlock = (Math.floor(minutesSinceMidnight / 180) + 1) * 180
  const minutesUntil = (nextBlock - minutesSinceMidnight + 24 * 60) % (24 * 60) || 24 * 60
  return { hours: Math.floor(minutesUntil / 60), minutes: minutesUntil % 60 }
}

export function getAccentName(oklch: string): string {
  const preset = ACCENT_PRESETS.find((candidate) => candidate.oklch === oklch)
  return preset?.name || "Saved colour"
}

// ── Accent application ──────────────────────────────────────────────────────

export function applyAccent(oklch: string): void {
  const root = rootElement()
  const accent = `oklch(${oklch})`
  const foreground = readableForeground(oklch)

  for (const variable of [
    "--primary",
    "--ring",
    "--sidebar-primary",
    "--sidebar-ring",
    "--chart-1",
  ]) {
    root.style.setProperty(variable, accent)
  }

  for (const variable of ["--primary-foreground", "--sidebar-primary-foreground"]) {
    root.style.setProperty(variable, foreground)
  }

  const dark = root.classList.contains("dark")
  root.style.setProperty("--accent", mixedColour(accent, dark ? 24 : 8, "var(--background)"))
  root.style.setProperty("--secondary", mixedColour(accent, dark ? 42 : 8, "var(--background)"))
  // Secondary surfaces are the accent tinted over the background, which in dark
  // mode is far darker than the accent itself. Derive their foreground from the
  // rendered tint (42% dark / 8% light) so pills and secondary buttons keep
  // readable text for any accent hue.
  root.style.setProperty("--secondary-foreground", readableForegroundOnMixed(accent, dark ? 42 : 8))
  root.style.setProperty("--accent-foreground", readableForegroundOnMixed(accent, dark ? 24 : 8))
  // Accent used as text (chips, icons, inline labels) must pass 4.5:1 against
  // the background it renders on, which the raw accent shade does not do in
  // light mode. Derived per accent so it follows dynamic colour changes.
  root.style.setProperty("--accent-text", `oklch(${readableAccentText(accent, dark ? 5 : 4.7)})`)
  root.style.setProperty("--sidebar-accent", mixedColour(accent, dark ? 30 : 8, "var(--sidebar)"))
  // The sidebar-accent chip is always a dark tint in dark mode and a light tint
  // in light mode, so its foreground is theme-fixed rather than accent-derived.
  root.style.setProperty("--sidebar-accent-foreground", dark ? "oklch(1 0 0)" : "oklch(0 0 0)")
  root.style.setProperty("--sidebar-border", mixedColour(accent, dark ? 12 : 8, "var(--input)"))
  root.style.setProperty("--glow-primary", mixedColour(accent, 72, "transparent"))
}

export function reapplyAccent(oklch: string): void {
  applyAccent(oklch)
}

export function resetAccent(): void {
  const root = rootElement()
  for (const variable of [
    "--primary",
    "--ring",
    "--sidebar-primary",
    "--sidebar-ring",
    "--chart-1",
    "--primary-foreground",
    "--sidebar-primary-foreground",
    "--accent-foreground",
    "--secondary-foreground",
    "--accent-text",
    "--sidebar-accent-foreground",
    "--accent",
    "--secondary",
    "--sidebar-accent",
    "--sidebar-border",
    "--glow-primary",
  ]) {
    root.style.removeProperty(variable)
  }
}
