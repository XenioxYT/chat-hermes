function rootElement(): HTMLElement {
  return document.documentElement
}

function mixedColour(accent: string, percentage: number, base: string): string {
  return `color-mix(in srgb, ${accent} ${percentage}%, ${base})`
}

// ── Colour space conversion helpers ─────────────────────────────────

/** sRGB channel (0-1) to linear sRGB. */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Linear sRGB channel back to sRGB. */
function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/** Convert a hex colour string (#rrggbb) to an OKLCH component string. */
export function hexToOklch(hex: string): string {
  const h = hex.replace(/^#/, "")
  const r = parseInt(h.slice(0, 2), 16) / 255
  const g = parseInt(h.slice(2, 4), 16) / 255
  const b = parseInt(h.slice(4, 6), 16) / 255

  const rL = srgbToLinear(r)
  const gL = srgbToLinear(g)
  const bL = srgbToLinear(b)

  // Linear sRGB → LMS
  const l = 0.4122214708 * rL + 0.5363325363 * gL + 0.0514459929 * bL
  const m = 0.2119034982 * rL + 0.6806995451 * gL + 0.1073969566 * bL
  const s = 0.0883024619 * rL + 0.2817188376 * gL + 0.6299787005 * bL

  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  // LMS → OKLab
  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
  const b_ = 0.0259040371 * l_ - 0.7827717662 * m_ + 0.8081957660 * s_

  // OKLab → OKLCH
  const c = Math.sqrt(a * a + b_ * b_)
  const hDeg = Math.atan2(b_, a) * (180 / Math.PI)
  const hNorm = ((hDeg % 360) + 360) % 360

  return `${L.toFixed(4)} ${c.toFixed(4)} ${hNorm.toFixed(4)}`
}

/** Convert an OKLCH component string (\"L C H\") back to hex #rrggbb. */
export function oklchToHex(oklch: string): string {
  const parts = oklch.split(" ").filter(Boolean)
  if (parts.length < 3) return "#888888"
  const L = parseFloat(parts[0])
  const C = parseFloat(parts[1])
  const H = parseFloat(parts[2]) * (Math.PI / 180)

  const a = C * Math.cos(H)
  const b = C * Math.sin(H)

  // OKLab → LMS⁻¹
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b

  const lC = l_ * l_ * l_
  const mC = m_ * m_ * m_
  const sC = s_ * s_ * s_

  // LMS → Linear sRGB
  let rL = +4.0767416621 * lC - 3.3077115913 * mC + 0.2309699292 * sC
  let gL = -1.2684380046 * lC + 2.6097574011 * mC - 0.3413193965 * sC
  let bL = -0.0041960863 * lC - 0.7034186147 * mC + 1.7076147010 * sC

  const clamp = (v: number) => Math.max(0, Math.min(255, v))
  const to8 = (v: number) =>
    clamp(Math.round(linearToSrgb(v) * 255))
      .toString(16)
      .padStart(2, "0")

  return `#${to8(rL)}${to8(gL)}${to8(bL)}`
}

/** Get a hex approximation from the CSS-computed oklch() for the colour picker default. */
export function getCurrentAccentHex(): string {
  const computed = getComputedStyle(document.documentElement)
  const val = computed.getPropertyValue("--primary").trim()
  // val is "oklch(L C H)" or the raw oklch string if set via JS
  const match = val.match(/oklch\(([^)]+)\)/) || val.match(/^([\d.]+ [\d.]+ [\d.]+)/)
  if (match) return oklchToHex(match[1])
  return "#22c55e" // fallback green
}

// ── Blur strength ──────────────────────────────────────────────────

/** Apply blur strength across all glass surfaces via CSS variables. */
export function applyBlurStrength(px: number): void {
  const a = Math.min(100, Math.max(0, px))
  const root = rootElement()
  // glass  = supplied value
  // heavy  = supplied × 1.5  (clamped to 100)
  // backdrop = supplied × 0.5 (rounded to nearest int)
  root.style.setProperty("--blur-glass", `${a}px`)
  root.style.setProperty("--blur-glass-heavy", `${Math.min(100, Math.round(a * 1.5))}px`)
  root.style.setProperty("--blur-backdrop", `${Math.round(a * 0.5)}px`)
  root.style.setProperty("--blur-glass-input", `${Math.round(a * 0.56)}px`)
}

/** Reset blur to defaults (removes CSS variables so fallbacks apply). */
export function resetBlurStrength(): void {
  const root = rootElement()
  root.style.removeProperty("--blur-glass")
  root.style.removeProperty("--blur-glass-heavy")
  root.style.removeProperty("--blur-backdrop")
  root.style.removeProperty("--blur-glass-input")
}

// ── Dynamic colour helpers ─────────────────────────────────────────

export const ACCENT_PRESETS = [
  { name: "Green",   oklch: "0.65 0.22 147" },
  { name: "Teal",    oklch: "0.65 0.18 180" },
  { name: "Blue",    oklch: "0.60 0.20 240" },
  { name: "Purple",  oklch: "0.60 0.20 280" },
  { name: "Pink",    oklch: "0.65 0.22 330" },
  { name: "Red",     oklch: "0.55 0.24 25" },
  { name: "Orange",  oklch: "0.65 0.22 50" },
  { name: "Amber",   oklch: "0.70 0.22 80" },
]

/** Return the preset index for a given hour (0-23) — every 3 hours cycles through presets. */
export function getTimeOfDayColour(hour: number): string {
  const idx = Math.floor(hour / 3) % ACCENT_PRESETS.length
  return ACCENT_PRESETS[idx].oklch
}

/** Return a random preset colour (for new-conversation reset). */
export function getRandomPresetColour(): string {
  const idx = Math.floor(Math.random() * ACCENT_PRESETS.length)
  return ACCENT_PRESETS[idx].oklch
}

// ── Existing accent application ────────────────────────────────────

/**
 * Apply the saved accent colour to both foreground controls and the semantic
 * surface tokens used by the sidebar and menus. The latter are deliberately
 * derived from the accent rather than set to the raw accent, so selected and
 * hover surfaces remain subtle in both themes.
 */
export function applyAccent(oklch: string): void {
  const root = rootElement()
  const accent = `oklch(${oklch})`
  const dark = root.classList.contains("dark")

  // Core accent tokens.
  for (const variable of [
    "--primary",
    "--ring",
    "--sidebar-primary",
    "--sidebar-ring",
    "--chart-1",
  ]) {
    root.style.setProperty(variable, accent)
  }

  // Surface tokens were previously left at their green defaults. That made
  // sidebar badges, active sessions, search fields, and menu hovers ignore
  // the selected accent colour.
  root.style.setProperty(
    "--accent",
    mixedColour(accent, dark ? 24 : 8, "var(--background)"),
  )
  root.style.setProperty(
    "--accent-foreground",
    dark ? "var(--foreground)" : accent,
  )
  root.style.setProperty(
    "--secondary",
    mixedColour(accent, dark ? 42 : 8, "var(--background)"),
  )
  root.style.setProperty(
    "--secondary-foreground",
    dark ? "var(--foreground)" : accent,
  )
  root.style.setProperty(
    "--sidebar-accent",
    mixedColour(accent, dark ? 30 : 8, "var(--sidebar)"),
  )
  root.style.setProperty(
    "--sidebar-accent-foreground",
    dark ? accent : "var(--sidebar-foreground)",
  )
  root.style.setProperty(
    "--sidebar-border",
    mixedColour(accent, dark ? 12 : 8, "var(--input)"),
  )
}

/** Recalculate accent-derived surface tokens after changing light/dark mode. */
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
    "--accent",
    "--accent-foreground",
    "--secondary",
    "--secondary-foreground",
    "--sidebar-accent",
    "--sidebar-accent-foreground",
    "--sidebar-border",
  ]) {
    root.style.removeProperty(variable)
  }
}
