import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { fetchUserSettings, isLoggedIn, saveUserSettings } from "../../api/client"
import type { ExtraSettings, UserSettings } from "../../api/client"
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  DEFAULT_BLUR_STRENGTH,
  DEFAULT_CA_DIRECTION,
  DEFAULT_CA_STRENGTH,
  DEFAULT_FONT_SETTINGS,
  applyAccent,
  applyBlurStrength,
  applyCaStrength,
  applyFontSettings,
  clampBlurPx,
  getPalette,
  getTimeOfDayColour,
  isValidOklch,
  normaliseBlurOverrides,
  type BlurOverrides,
  type BlurSurface,
  type CaDirection,
  type ColorMode,
  type FontKey,
  type FontSettings,
  type ThemeMode,
} from "../../lib/theme"

const CACHE_KEY = "webchat_theme_cache"

// If an authenticated browser has no cached accent yet, keep the app hidden
// for the short settings request. This prevents the default CSS green from
// painting first and then being replaced by the saved server-side accent.
try {
  if (isLoggedIn() && !localStorage.getItem(CACHE_KEY)) {
    document.documentElement.dataset.themePending = "true"
  }
} catch {
  // Browser storage can be unavailable in private or restricted contexts.
}

function markThemeReady(): void {
  document.documentElement.removeAttribute("data-theme-pending")
}

type SaveState = "idle" | "saving" | "saved" | "error"

export interface ThemeSettings {
  theme: ThemeMode
  baseAccent: string
  effectiveAccent: string
  colorMode: ColorMode
  customColours: string[]
  blurStrength: number
  blurOverrides: BlurOverrides
  caStrength: number
  caDirection: CaDirection
  fonts: FontSettings
  reducedMotion: boolean
}

interface ThemeContextValue extends ThemeSettings {
  isDark: boolean
  isLoaded: boolean
  messageCount: number
  saveState: SaveState
  saveError: string | null
  setTheme: (theme: ThemeMode) => void
  setBaseAccent: (accent: string) => void
  setColourMode: (mode: ColorMode) => void
  setCustomColours: (colours: string[]) => void
  setBlurStrength: (strength: number) => void
  previewBlurStrength: (strength: number) => void
  setBlurOverrides: (overrides: BlurOverrides) => void
  previewBlur: (strength: number, overrides: BlurOverrides) => void
  setCaStrength: (strength: number) => void
  previewCaStrength: (strength: number) => void
  setCaDirection: (direction: CaDirection) => void
  previewCaDirection: (direction: CaDirection) => void
  setFont: (role: keyof FontSettings, font: FontKey) => void
  setReducedMotion: (enabled: boolean) => void
  resetAppearance: () => void
  beginSession: (sessionId: string | null) => void
  recordCompletedTurn: () => void
  retryLastSave: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function clampBlur(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : DEFAULT_BLUR_STRENGTH))
}

function normaliseFonts(extra: ExtraSettings | Partial<FontSettings> | undefined, fallback: FontSettings): FontSettings {
  const source = (extra || {}) as Partial<ExtraSettings> & Partial<FontSettings>
  const valid = (value: unknown, defaultValue: FontKey): FontKey => {
    return value === "inter" || value === "google_sans" || value === "system" || value === "jetbrains_mono"
      ? value
      : defaultValue
  }
  return {
    ui: valid(source.ui_font ?? source.ui, fallback.ui),
    message: valid(source.message_font ?? source.message, fallback.message),
    reasoning: valid(source.reasoning_font ?? source.reasoning, fallback.reasoning),
  }
}

function readCachedSettings(): ThemeSettings {
  const fallback: ThemeSettings = {
    theme: "dark",
    baseAccent: DEFAULT_ACCENT,
    effectiveAccent: DEFAULT_ACCENT,
    colorMode: "static",
    customColours: [],
    blurStrength: DEFAULT_BLUR_STRENGTH,
    blurOverrides: {},
    caStrength: DEFAULT_CA_STRENGTH,
    caDirection: DEFAULT_CA_DIRECTION,
    fonts: DEFAULT_FONT_SETTINGS,
    reducedMotion: false,
  }
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return fallback
    const cached = JSON.parse(raw) as Partial<ThemeSettings>
    const baseAccent = typeof cached.baseAccent === "string" && isValidOklch(cached.baseAccent)
      ? cached.baseAccent
      : DEFAULT_ACCENT
    const effectiveAccent = typeof cached.effectiveAccent === "string" && isValidOklch(cached.effectiveAccent)
      ? cached.effectiveAccent
      : baseAccent
    const customColours = Array.isArray(cached.customColours)
      ? cached.customColours.filter((colour): colour is string => typeof colour === "string" && isValidOklch(colour))
      : []
    const legacyTheme = localStorage.getItem("webchat_theme")
    const theme = cached.theme === "light" || cached.theme === "system"
      ? cached.theme
      : legacyTheme === "light" || legacyTheme === "system"
        ? legacyTheme
        : "dark"
    const colorMode = cached.colorMode === "time" || cached.colorMode === "message_count" ? cached.colorMode : "static"
    const fonts = normaliseFonts(cached.fonts as FontSettings | undefined, DEFAULT_FONT_SETTINGS)
    return {
      theme,
      baseAccent,
      effectiveAccent,
      colorMode,
      customColours,
      blurStrength: clampBlurPx(Number(cached.blurStrength)),
      blurOverrides: normaliseBlurOverrides(cached.blurOverrides),
      caStrength: clampBlurPx(Number(cached.caStrength)),
      caDirection: cached.caDirection === "vertical" || cached.caDirection === "both" ? cached.caDirection : "horizontal",
      fonts,
      reducedMotion: cached.reducedMotion === true,
    }
  } catch {
    return fallback
  }
}

function cacheSettings(settings: ThemeSettings): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(settings))
    localStorage.setItem("webchat_theme", settings.theme === "system" ? "system" : settings.theme)
  } catch {
    // Private browsing or a full storage quota should not break the UI.
  }
}

function resolvedIsDark(theme: ThemeMode): boolean {
  if (theme === "dark") return true
  if (theme === "light") return false
  return window.matchMedia("(prefers-color-scheme: dark)").matches
}

function applySettingsToDom(settings: ThemeSettings): void {
  const root = document.documentElement
  // Suppress every colour transition for this frame: a theme flip touches
  // background, borders and shadows on nearly every element at once, and the
  // simultaneous transitions read as a smear instead of a snap.
  root.classList.add("theme-switching")
  root.classList.toggle("dark", resolvedIsDark(settings.theme))
  root.classList.toggle("reduce-motion", settings.reducedMotion)
  applyAccent(settings.effectiveAccent)
  applyBlurStrength(settings.blurStrength, settings.blurOverrides)
  applyCaStrength(settings.caStrength, settings.caDirection)
  applyFontSettings(settings.fonts)
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove("theme-switching"))
  })
}

function extraFromSettings(settings: ThemeSettings): ExtraSettings {
  return {
    custom_colors: settings.customColours,
    color_mode: settings.colorMode,
    blur_strength: settings.blurStrength,
    blur_overrides: settings.blurOverrides,
    ca_strength: settings.caStrength,
    ca_direction: settings.caDirection,
    ui_font: settings.fonts.ui,
    message_font: settings.fonts.message,
    reasoning_font: settings.fonts.reasoning,
    reduced_motion: settings.reducedMotion,
  }
}

function dynamicAccent(settings: ThemeSettings, messageCount: number, now = new Date()): string {
  const palette = getPalette(settings.customColours)
  if (settings.colorMode === "time") return getTimeOfDayColour(now.getHours(), palette)
  if (settings.colorMode === "message_count") return palette[messageCount % palette.length] || DEFAULT_ACCENT
  return settings.baseAccent
}

function settingsFromServer(server: UserSettings, fallback: ThemeSettings): ThemeSettings {
  const extra = server.extra || {}
  const customColours = Array.isArray(extra.custom_colors)
    ? extra.custom_colors.filter((colour): colour is string => typeof colour === "string" && isValidOklch(colour))
    : []
  const next: ThemeSettings = {
    theme: server.theme === "light" || server.theme === "system" ? server.theme : fallback.theme,
    baseAccent: typeof server.accent_color === "string" && isValidOklch(server.accent_color)
      ? server.accent_color
      : fallback.baseAccent,
    effectiveAccent: fallback.effectiveAccent,
    colorMode: extra.color_mode === "time" || extra.color_mode === "message_count" ? extra.color_mode : "static",
    customColours,
    blurStrength: clampBlurPx(typeof extra.blur_strength === "number" ? extra.blur_strength : fallback.blurStrength),
    blurOverrides: normaliseBlurOverrides(extra.blur_overrides),
    caStrength: clampBlurPx(typeof extra.ca_strength === "number" ? extra.ca_strength : fallback.caStrength),
    caDirection: extra.ca_direction === "vertical" || extra.ca_direction === "both" ? extra.ca_direction : "horizontal",
    fonts: normaliseFonts(extra, fallback.fonts),
    reducedMotion: extra.reduced_motion === true,
  }
  next.effectiveAccent = dynamicAccent(next, 0)
  return next
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<ThemeSettings>(() => readCachedSettings())
  const [isLoaded, setIsLoaded] = useState(false)
  const [messageCount, setMessageCount] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>("idle")
  const [saveError, setSaveError] = useState<string | null>(null)
  const settingsRef = useRef(settings)
  const activeSessionRef = useRef<string | null>(null)
  const messageCountRef = useRef(0)
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const saveSequenceRef = useRef(0)
  const lastPatchRef = useRef<Partial<UserSettings> | null>(null)

  useEffect(() => {
    const root = document.documentElement
    const device = navigator as Navigator & {
      deviceMemory?: number
      connection?: { saveData?: boolean }
    }
    const lowPower = Boolean(
      (device.deviceMemory !== undefined && device.deviceMemory <= 4)
        || navigator.hardwareConcurrency <= 4
        || device.connection?.saveData,
    )
    root.dataset.performance = lowPower ? "lite" : "full"
    applyBlurStrength(settingsRef.current.blurStrength, settingsRef.current.blurOverrides)
    return () => {
      delete root.dataset.performance
    }
  }, [])

  const enqueueSave = useCallback((patch: Partial<UserSettings>) => {
    const sequence = ++saveSequenceRef.current
    lastPatchRef.current = patch
    setSaveState("saving")
    setSaveError(null)
    const request = saveQueueRef.current.then(() => saveUserSettings(patch))
    saveQueueRef.current = request.then(() => undefined, () => undefined)
    request.then(
      () => {
        if (sequence === saveSequenceRef.current) setSaveState("saved")
      },
      (error) => {
        if (sequence !== saveSequenceRef.current) return
        setSaveState("error")
        setSaveError(error instanceof Error ? error.message : "Settings could not be saved")
      },
    )
  }, [])

  const commit = useCallback((next: ThemeSettings, patch: Partial<UserSettings>) => {
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applySettingsToDom(next)
    enqueueSave(patch)
  }, [enqueueSave])

  const loadSettings = useCallback(async () => {
    if (!isLoggedIn()) {
      markThemeReady()
      setIsLoaded(true)
      return
    }
    try {
      const server = await fetchUserSettings()
      const next = settingsFromServer(server, settingsRef.current)
      settingsRef.current = next
      setSettings(next)
      cacheSettings(next)
      applySettingsToDom(next)
    } catch {
      // Cached settings remain active while the API is unavailable.
    } finally {
      markThemeReady()
      setIsLoaded(true)
    }
  }, [])

  useLayoutEffect(() => {
    applySettingsToDom(settings)
  }, [settings])

  useEffect(() => {
    void loadSettings()
    const authHandler = () => {
      if (isLoggedIn()) {
        if (!localStorage.getItem(CACHE_KEY)) document.documentElement.dataset.themePending = "true"
        void loadSettings()
      } else {
        markThemeReady()
      }
    }
    window.addEventListener("auth-changed", authHandler)
    return () => window.removeEventListener("auth-changed", authHandler)
  }, [loadSettings])

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const handleChange = () => {
      if (settingsRef.current.theme === "system") applySettingsToDom(settingsRef.current)
    }
    media.addEventListener?.("change", handleChange)
    return () => media.removeEventListener?.("change", handleChange)
  }, [])

  useEffect(() => {
    if (settingsRef.current.colorMode !== "time") return
    const tick = () => {
      const current = settingsRef.current
      if (current.colorMode !== "time") return
      const effectiveAccent = dynamicAccent(current, messageCountRef.current)
      if (effectiveAccent === current.effectiveAccent) return
      const next = { ...current, effectiveAccent }
      settingsRef.current = next
      setSettings(next)
      cacheSettings(next)
      applySettingsToDom(next)
    }
    tick()
    const interval = window.setInterval(tick, 60_000)
    return () => window.clearInterval(interval)
  }, [settings.colorMode])

  const setTheme = useCallback((theme: ThemeMode) => {
    const current = settingsRef.current
    const next = { ...current, theme }
    commit(next, { theme })
  }, [commit])

  const setBaseAccent = useCallback((accent: string) => {
    if (!isValidOklch(accent)) return
    const current = settingsRef.current
    const next = { ...current, baseAccent: accent }
    next.effectiveAccent = current.colorMode === "static" ? accent : dynamicAccent(next, messageCountRef.current)
    commit(next, { accent_color: accent })
  }, [commit])

  const updateExtra = useCallback((next: ThemeSettings) => {
    commit(next, { extra: extraFromSettings(next) })
  }, [commit])

  const setColourMode = useCallback((colorMode: ColorMode) => {
    const current = settingsRef.current
    const next = { ...current, colorMode }
    next.effectiveAccent = dynamicAccent(next, messageCountRef.current)
    updateExtra(next)
  }, [updateExtra])

  const setCustomColours = useCallback((customColours: string[]) => {
    const filtered = customColours.filter(isValidOklch).slice(0, 24)
    const current = settingsRef.current
    const next = { ...current, customColours: filtered }
    next.effectiveAccent = dynamicAccent(next, messageCountRef.current)
    updateExtra(next)
  }, [updateExtra])

  const setBlurStrength = useCallback((blurStrength: number) => {
    const current = settingsRef.current
    const next = { ...current, blurStrength: clampBlur(blurStrength) }
    updateExtra(next)
  }, [updateExtra])

  const previewBlurStrength = useCallback((blurStrength: number) => {
    const current = settingsRef.current
    const next = { ...current, blurStrength: clampBlur(blurStrength) }
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applyBlurStrength(next.blurStrength, next.blurOverrides)
  }, [])

  const setBlurOverrides = useCallback((blurOverrides: BlurOverrides) => {
    const current = settingsRef.current
    updateExtra({ ...current, blurOverrides: normaliseBlurOverrides(blurOverrides) })
  }, [updateExtra])

  const previewBlur = useCallback((blurStrength: number, blurOverrides: BlurOverrides) => {
    const current = settingsRef.current
    const next = {
      ...current,
      blurStrength: clampBlur(blurStrength),
      blurOverrides: normaliseBlurOverrides(blurOverrides),
    }
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applyBlurStrength(next.blurStrength, next.blurOverrides)
  }, [])

  const setCaStrength = useCallback((caStrength: number) => {
    const current = settingsRef.current
    updateExtra({ ...current, caStrength: clampBlurPx(caStrength) })
  }, [updateExtra])

  const previewCaStrength = useCallback((caStrength: number) => {
    const current = settingsRef.current
    const next = { ...current, caStrength: clampBlurPx(caStrength) }
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applyCaStrength(next.caStrength, next.caDirection)
  }, [])

  const setCaDirection = useCallback((caDirection: CaDirection) => {
    const current = settingsRef.current
    updateExtra({ ...current, caDirection })
  }, [updateExtra])

  const previewCaDirection = useCallback((caDirection: CaDirection) => {
    const current = settingsRef.current
    const next = { ...current, caDirection }
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applyCaStrength(next.caStrength, next.caDirection)
  }, [])

  const setFont = useCallback((role: keyof FontSettings, font: FontKey) => {
    const current = settingsRef.current
    const next = { ...current, fonts: { ...current.fonts, [role]: font } }
    updateExtra(next)
  }, [updateExtra])

  const setReducedMotion = useCallback((reducedMotion: boolean) => {
    const current = settingsRef.current
    updateExtra({ ...current, reducedMotion })
  }, [updateExtra])

  const resetAppearance = useCallback(() => {
    const next: ThemeSettings = {
      theme: "dark",
      baseAccent: DEFAULT_ACCENT,
      effectiveAccent: DEFAULT_ACCENT,
      colorMode: "static",
      customColours: [],
      blurStrength: DEFAULT_BLUR_STRENGTH,
      blurOverrides: {},
      caStrength: DEFAULT_CA_STRENGTH,
      caDirection: DEFAULT_CA_DIRECTION,
      fonts: DEFAULT_FONT_SETTINGS,
      reducedMotion: false,
    }
    commit(next, {
      theme: next.theme,
      accent_color: next.baseAccent,
      extra: extraFromSettings(next),
    })
  }, [commit])

  const beginSession = useCallback((sessionId: string | null) => {
    if (activeSessionRef.current === sessionId) return
    activeSessionRef.current = sessionId
    messageCountRef.current = 0
    setMessageCount(0)
    const current = settingsRef.current
    if (current.colorMode === "message_count") {
      const next = { ...current, effectiveAccent: dynamicAccent(current, 0) }
      settingsRef.current = next
      setSettings(next)
      cacheSettings(next)
      applySettingsToDom(next)
    }
  }, [])

  const recordCompletedTurn = useCallback(() => {
    messageCountRef.current += 1
    const count = messageCountRef.current
    setMessageCount(count)
    const current = settingsRef.current
    if (current.colorMode !== "message_count") return
    const next = { ...current, effectiveAccent: dynamicAccent(current, count) }
    settingsRef.current = next
    setSettings(next)
    cacheSettings(next)
    applySettingsToDom(next)
  }, [])

  const retryLastSave = useCallback(() => {
    if (lastPatchRef.current) enqueueSave(lastPatchRef.current)
  }, [enqueueSave])

  const value = useMemo<ThemeContextValue>(() => ({
    ...settings,
    isDark: resolvedIsDark(settings.theme),
    isLoaded,
    messageCount,
    saveState,
    saveError,
    setTheme,
    setBaseAccent,
    setColourMode,
    setCustomColours,
    setBlurStrength,
    previewBlurStrength,
    setBlurOverrides,
    previewBlur,
    setCaStrength,
    previewCaStrength,
    setCaDirection,
    previewCaDirection,
    setFont,
    setReducedMotion,
    resetAppearance,
    beginSession,
    recordCompletedTurn,
    retryLastSave,
  }), [
    settings,
    isLoaded,
    messageCount,
    saveState,
    saveError,
    setTheme,
    setBaseAccent,
    setColourMode,
    setCustomColours,
    setBlurStrength,
    previewBlurStrength,
    setBlurOverrides,
    previewBlur,
    setCaStrength,
    previewCaStrength,
    setCaDirection,
    previewCaDirection,
    setFont,
    setReducedMotion,
    resetAppearance,
    beginSession,
    recordCompletedTurn,
    retryLastSave,
  ])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useThemeSettings(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) throw new Error("useThemeSettings must be used inside ThemeProvider")
  return context
}
