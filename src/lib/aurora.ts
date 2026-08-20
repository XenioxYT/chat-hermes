/* Aurora border glow for the message input.
 *
 * Replaces the old rotating conic "snake" ring with canvas-drawn light rays
 * that glow through the glass panel of the input (see .aurora-glow in
 * index.css).
 *
 * Palette (per spec): 75% of rays use the exact --primary colour; 25% use
 * discrete hues 20-40deg either side of the primary. No in-canvas colour
 * mixing — the CSS blur on the ring is what blends neighbouring rays.
 *
 * Procedural: rays are born, shimmer for a lifetime (6-16s), fade out and are
 * replaced by a fresh ray with new position/width/colour/phases — they never
 * just loop an eternal animation.
 *
 * Live theming: the primary accent is applied by the app as an inline style
 * on <html> (applyAccent in lib/theme.ts), so a MutationObserver on
 * documentElement re-resolves --primary/--background the moment the user
 * changes accent or theme in settings. Blend rays store their offset relative
 * to the primary hue, so every ray re-tints to the new accent immediately.
 */

function mulberry32(a: number) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Resolve any CSS colour (var(), oklch, hex, ...) to {r,g,b} in 0-1 range.
 *  The probe resolves var() through the browser's computed-style engine; the
 *  canvas does the colour-space conversion. A plain rgb() regex isn't enough:
 *  this app's tokens are oklch, which Chromium serialises as `oklch(...)` in
 *  computed styles, so an offscreen 1x1 canvas + getImageData is the reliable
 *  way to get actual sRGB bytes. */
function resolveColorToRGB(cssValue: string): { r: number; g: number; b: number } | null {
  try {
    const probe = document.createElement("div")
    probe.style.color = cssValue
    probe.style.display = "none"
    document.body.appendChild(probe)
    const resolved = getComputedStyle(probe).color
    document.body.removeChild(probe)
    const m = /rgba?\(([^)]+)\)/i.exec(resolved)
    if (m) {
      const parts = m[1].split(",").map((s) => parseFloat(s))
      if (parts.length >= 3 && !parts.slice(0, 3).some((n) => isNaN(n))) {
        return { r: parts[0] / 255, g: parts[1] / 255, b: parts[2] / 255 }
      }
    }
    // Non-sRGB serialization (oklch/oklab/lab/lch/hsl) — let the canvas
    // engine convert it and read back the actual pixels.
    const c = document.createElement("canvas")
    c.width = 1
    c.height = 1
    const cctx = c.getContext("2d")
    if (!cctx) return null
    cctx.clearRect(0, 0, 1, 1)
    cctx.fillStyle = resolved
    cctx.fillRect(0, 0, 1, 1)
    const d = cctx.getImageData(0, 0, 1, 1).data
    return { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255 }
  } catch {
    return null
  }
}

function rgbHue(r: number, g: number, b: number) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return 0
  let h =
    max === r
      ? (g - b) / (max - min)
      : max === g
        ? (b - r) / (max - min) + 2
        : (r - g) / (max - min) + 4
  h *= 60
  return h < 0 ? h + 360 : h
}

function isDarkTheme(): boolean {
  const rgb = resolveColorToRGB("var(--background)")
  if (rgb) {
    const luminance = 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b
    return luminance < 0.5
  }
  return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches)
}

const smooth = (t: number) => t * t * (3 - 2 * t)

interface AuroraRay {
  /* Horizontal offset as a FRACTION of the current spacing, so rays re-space
     cleanly when the box resizes instead of restarting. */
  xJitter: number
  isBlend: boolean
  off: number
  sat: number
  lightJitter: number
  bw: number
  tier: number
  s1: number
  p1: number
  s2: number
  p2: number
  s3: number
  p3: number
  s4: number
  p4: number
  amp: number
  base: number
  born: number
  lifetime: number
  fadeIn: number
  fadeOut: number
  sweep: number
}

export type AuroraMode = "rays" | "radial"

export interface AuroraRenderer {
  start: () => void
  stop: () => void
  destroy: () => void
}

/**
 * `mode: "rays"` (default) draws parallel vertical rays — the message input
 * glow. `mode: "radial"` draws rays as annular wedges radiating from the
 * canvas centre — a sunburst/starburst mark. Both share the same palette,
 * envelope, flicker and sweep logic.
 */
export function createAuroraRenderer(
  canvas: HTMLCanvasElement,
  opts: { mode?: AuroraMode } = {},
): AuroraRenderer {
  const mode = opts.mode ?? "rays"
  const ctx = canvas.getContext("2d")
  if (!ctx) return { start: () => {}, stop: () => {}, destroy: () => {} }

  const parent = canvas.parentElement
  const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)")
  let reduceMotion = Boolean(motionQuery?.matches || document.documentElement.classList.contains("reduce-motion"))
  const device = navigator as Navigator & {
    deviceMemory?: number
    connection?: { saveData?: boolean }
  }
  const lowPower = Boolean(
    (device.deviceMemory !== undefined && device.deviceMemory <= 4)
      || navigator.hardwareConcurrency <= 4
      || device.connection?.saveData,
  )

  let raf = 0
  let running = false
  let fadingOut = false
  let suspended = false
  let fade = 0
  let lastNow = 0
  let lastPaint = 0
  let t0 = 0
  const FADE = 0.45 // seconds for the whole effect to fade in/out
  let w = 0
  let h = 0
  let dpr = 1
  let rays: AuroraRay[] = []
  let spacing = 1
  // Time-seeded: a fresh pattern every session, and runtime re-rolls draw from
  // the same stream so rays never repeat.
  const rnd = mulberry32((Date.now() ^ 20260807) >>> 0)

  // Theme-derived values — refreshed in refreshTheme() on start() and live via
  // the MutationObserver below.
  let dark = true
  let dim = 1
  let composite: GlobalCompositeOperation = "lighter"
  let baseHue = 160
  let pr = 16
  let pg = 185
  let pb = 129 // fallback teal if --primary can't be resolved

  /** Roll a brand-new ray for slot i, born at time `born` (seconds, can be
   *  negative to stagger initial births). Every field is re-rolled, so each
   *  generation of a slot looks different from the last. */
  const spawn = (i: number, born: number): AuroraRay => {
    const isBlend = rnd() < 0.25
    const tierRoll = rnd()
    const radial = mode === "radial"
    return {
      xJitter: (rnd() * 2 - 1) * 0.35,
      isBlend,
      /* Blend hues sit 20-40deg either side of the primary hue. */
      off: isBlend ? (rnd() < 0.5 ? -1 : 1) * (20 + rnd() * 20) : 0,
      sat: 85 + rnd() * 12,
      lightJitter: (rnd() * 2 - 1) * 8,
      /* Broad aurora swathes (primary 44-80px, blends 54-88px). In radial
         mode `bw` is an angular width in degrees (primary 8-18deg, blends
         10-22deg) so the sunburst rays read individually with small gaps. */
      bw: radial
        ? isBlend
          ? 10 + rnd() * 12
          : 8 + rnd() * 10
        : isBlend
          ? 54 + rnd() * 34
          : 44 + rnd() * 36,
      tier: tierRoll < 0.25 ? 1.15 : tierRoll < 0.75 ? 1.0 : 0.6,
      s1: 0.8 + rnd() * 2.6,
      p1: rnd() * Math.PI * 2,
      s2: 1.0 + rnd() * 3.4,
      p2: rnd() * Math.PI * 2,
      s3: 0.4 + rnd() * 1.8,
      p3: rnd() * Math.PI * 2,
      s4: 0.6 + rnd() * 2.0,
      p4: rnd() * Math.PI * 2,
      amp: 0.45 + rnd() * 0.6,
      base: 0.3 + rnd() * 0.3,
      born,
      lifetime: 6 + rnd() * 10,
      fadeIn: 1.2 + rnd() * 1.0,
      fadeOut: 1.2 + rnd() * 1.2,
      sweep: 0.5 + rnd() * 0.9,
    }
  }

  const build = () => {
    // Radial: ~26 rays evenly spaced around the circle; spacing is in degrees.
    // Vertical: rays spaced roughly every 62px across the box width.
    const n =
      mode === "radial"
        ? Math.max(lowPower ? 12 : 16, Math.round(360 / (lowPower ? 18 : 14)))
        : Math.max(lowPower ? 8 : 12, Math.round(w / (lowPower ? 78 : 62)))
    spacing = mode === "radial" ? 360 / n : w / n
    rays = []
    for (let i = 0; i < n; i++) {
      const r = spawn(i, 0)
      // Stagger: each ray starts at a random point in its life so the field
      // is already varied (some fading in, some dying) at t=0.
      r.born = -rnd() * r.lifetime
      rays.push(r)
    }
  }

  const resize = () => {
    if (!parent) return
    dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.15 : 1.5)
    w = parent.clientWidth
    h = parent.clientHeight
    canvas.width = Math.max(1, Math.round(w * dpr))
    canvas.height = Math.max(1, Math.round(h * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (rays.length === 0) {
      build()
    } else {
      // Non-destructive resize: every ray's identity, phases and birth time
      // survive; only the spacing changes. Rays store position as a slot
      // index + spacing fraction, so this is purely geometric — the
      // animation carries on instead of restarting. NB: radial mode spaces
      // rays in DEGREES around the circle, not pixels across the width.
      spacing = mode === "radial" ? 360 / rays.length : w / rays.length
    }
  }
  resize()
  const ro = new ResizeObserver(resize)
  if (parent) ro.observe(parent)

  const envelope = (r: AuroraRay, age: number) => {
    if (age < r.fadeIn) return smooth(Math.max(0, age) / r.fadeIn)
    const untilDeath = r.lifetime - age
    if (untilDeath < r.fadeOut) return untilDeath <= 0 ? 0 : smooth(untilDeath / r.fadeOut)
    return 1
  }

  const draw = (t: number) => {
    ctx.clearRect(0, 0, w, h)
    ctx.globalCompositeOperation = composite

    // ── Radial mode: annular wedges radiating from the canvas centre ──
    if (mode === "radial") {
      const cx = w / 2
      const cy = h / 2
      // Inscribed circle, NOT the corner distance: painting rays out to
      // hypot(w,h)/2 fills the square's corners and reads as a square
      // silhouette around the glow. The halo must stay circular, so cap
      // at min(w,h)/2 and let the CSS mask fade the rim.
      const r = Math.min(w, h) / 2
      // Wedges start slightly out from the centre (the logo's core dot sits
      // there) so the additive composite doesn't blow out the middle.
      const r0 = Math.max(1, r * 0.12)
      for (let i = 0; i < rays.length; i++) {
        const ray = rays[i]
        const age = t - ray.born
        if (age >= ray.lifetime) {
          rays[i] = spawn(i, t)
          continue
        }
        const env = envelope(ray, age)
        if (env <= 0.004) continue
        const flick =
          ray.base + ray.amp * (0.5 + 0.5 * Math.sin(t * ray.s1 + ray.p1)) * (0.6 + 0.4 * Math.sin(t * ray.s2 + ray.p2))
        const alpha =
          Math.min(1, flick * ray.tier) * dim * 0.65 * (ray.isBlend ? 0.85 : 1.0) * env * fade
        // Angular position: base slot + jitter + lifetime drift (sweep) + wobbles.
        const lifeProgress = age / ray.lifetime
        const angDeg =
          (i + 0.5) * spacing +
          ray.xJitter * spacing +
          (lifeProgress - 0.5) * ray.sweep * spacing +
          Math.sin(t * ray.s3 + ray.p3) * spacing * 0.3 +
          Math.sin(t * ray.s1 * 0.45 + ray.p1) * spacing * 0.25 +
          Math.sin(t * 0.18 * (1 + ray.s2 * 0.1) + ray.p2) * spacing * 0.35
        const a0 = ((angDeg - ray.bw / 2) * Math.PI) / 180
        const a1 = ((angDeg + ray.bw / 2) * Math.PI) / 180
        const grad = ctx.createRadialGradient(cx, cy, r0, cx, cy, r)
        if (ray.isBlend) {
          const hue = (baseHue + ray.off + 360) % 360
          const light = (dark ? 68 : 42) + ray.lightJitter
          grad.addColorStop(0, `hsla(${hue},${ray.sat}%,${light}%,${alpha * 0.35})`)
          grad.addColorStop(0.7, `hsla(${hue},${ray.sat}%,${light}%,${alpha * 0.65})`)
          grad.addColorStop(1, `hsla(${hue},${ray.sat}%,${light}%,${alpha})`)
        } else {
          grad.addColorStop(0, `rgba(${pr},${pg},${pb},${alpha * 0.35})`)
          grad.addColorStop(0.7, `rgba(${pr},${pg},${pb},${alpha * 0.65})`)
          grad.addColorStop(1, `rgba(${pr},${pg},${pb},${alpha})`)
        }
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(cx + r0 * Math.cos(a0), cy + r0 * Math.sin(a0))
        ctx.arc(cx, cy, r, a0, a1)
        ctx.lineTo(cx + r0 * Math.cos(a1), cy + r0 * Math.sin(a1))
        ctx.arc(cx, cy, r0, a1, a0, true)
        ctx.closePath()
        ctx.fill()
      }
      return
    }

    for (let i = 0; i < rays.length; i++) {
      const r = rays[i]
      const age = t - r.born
      if (age >= r.lifetime) {
        // Old ray has faded out — replace it with a fresh procedural ray.
        rays[i] = spawn(i, t)
        continue
      }
      const env = envelope(r, age)
      if (env <= 0.004) continue
      const flick =
        r.base + r.amp * (0.5 + 0.5 * Math.sin(t * r.s1 + r.p1)) * (0.6 + 0.4 * Math.sin(t * r.s2 + r.p2))
      const alpha =
        Math.min(1, flick * r.tier) * dim * 0.5 * (r.isBlend ? 0.85 : 1.0) * env * fade
      // Life-long horizontal sweep plus the existing wobbles: rays travel
      // across the box as they live, instead of hovering in place.
      const lifeProgress = age / r.lifetime
      const slotX = (i + 0.5) * spacing
      const x =
        slotX +
        r.xJitter * spacing +
        (lifeProgress - 0.5) * r.sweep * spacing +
        Math.sin(t * r.s3 + r.p3) * spacing * 0.3 +
        Math.sin(t * r.s1 * 0.45 + r.p1) * spacing * 0.25 +
        Math.sin(t * 0.18 * (1 + r.s2 * 0.1) + r.p2) * spacing * 0.35
      // Brightest point rides near the bottom edge (90-100% height)
      const pk = 0.9 + 0.1 * (0.5 + 0.5 * Math.sin(t * r.s4 + r.p4))
      const g = ctx.createLinearGradient(0, 0, 0, h)
      if (r.isBlend) {
        // Hue derived from the CURRENT primary hue — follows accent changes.
        const hue = (baseHue + r.off + 360) % 360
        const light = (dark ? 68 : 42) + r.lightJitter
        g.addColorStop(0, `hsla(${hue},${r.sat}%,${light}%,${alpha * 0.15})`)
        g.addColorStop(Math.max(0.01, pk - 0.25), `hsla(${hue},${r.sat}%,${light}%,${alpha * 0.5})`)
        g.addColorStop(pk, `hsla(${hue},${r.sat}%,${light}%,${alpha})`)
        g.addColorStop(1, `hsla(${hue},${r.sat}%,${light}%,${alpha * 0.9})`)
      } else {
        // Primary rays use the CURRENT resolved --primary RGB directly.
        g.addColorStop(0, `rgba(${pr},${pg},${pb},${alpha * 0.15})`)
        g.addColorStop(Math.max(0.01, pk - 0.25), `rgba(${pr},${pg},${pb},${alpha * 0.5})`)
        g.addColorStop(pk, `rgba(${pr},${pg},${pb},${alpha})`)
        g.addColorStop(1, `rgba(${pr},${pg},${pb},${alpha * 0.9})`)
      }
      ctx.fillStyle = g
      ctx.fillRect(x - r.bw / 2, 0, r.bw, h)
    }
  }

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop)
    const frameInterval = lowPower ? 1000 / 24 : 1000 / 30
    if (lastPaint && now - lastPaint < frameInterval) return
    const dt = Math.min(0.1, (now - lastNow) / 1000)
    lastNow = now
    lastPaint = now
    const t = (now - t0) / 1000
    if (fadingOut) {
      fade = Math.max(0, fade - dt / FADE)
      if (fade <= 0) {
        // Fade-out complete — stop the loop and blank the canvas.
        fade = 0
        fadingOut = false
        running = false
        cancelAnimationFrame(raf)
        raf = 0
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        return
      }
    } else if (fade < 1) {
      fade = Math.min(1, fade + dt / FADE)
    }
    draw(t)
  }

  const refreshTheme = () => {
    reduceMotion = Boolean(motionQuery?.matches || document.documentElement.classList.contains("reduce-motion"))
    dark = isDarkTheme()
    dim = dark ? 1 : 0.85
    composite = dark ? "lighter" : "source-over"
    const rgb = resolveColorToRGB("var(--primary)")
    if (rgb) {
      pr = Math.round(rgb.r * 255)
      pg = Math.round(rgb.g * 255)
      pb = Math.round(rgb.b * 255)
      baseHue = rgbHue(rgb.r, rgb.g, rgb.b)
    }
  }

  // Live theme/accent adaptation: the app sets --primary (and toggles the
  // .dark class) as inline style/class on <html>. Watch those attributes and
  // re-resolve on change — the next frame re-tints every ray.
  let themeTimer = 0
  let themeObserver: MutationObserver | null = null
  const scheduleThemeRefresh = () => {
    if (themeTimer) return
    themeTimer = window.setTimeout(() => {
      themeTimer = 0
      refreshTheme()
    }, 120)
  }
  try {
    themeObserver = new MutationObserver(scheduleThemeRefresh)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class"],
    })
  } catch {
    themeObserver = null
  }

  const handleVisibilityChange = () => {
    if (document.hidden) {
      suspended = running
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      return
    }
    if (!running || !suspended) return
    suspended = false
    refreshTheme()
    if (reduceMotion) {
      fade = 1
      draw(7)
      return
    }
    lastNow = performance.now()
    lastPaint = 0
    raf = requestAnimationFrame(loop)
  }

  const handleMotionChange = () => {
    refreshTheme()
    if (!running) return
    if (reduceMotion) {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      fade = 1
      draw(7)
    } else if (!document.hidden && !raf) {
      lastNow = performance.now()
      lastPaint = 0
      raf = requestAnimationFrame(loop)
    }
  }

  document.addEventListener("visibilitychange", handleVisibilityChange)
  motionQuery?.addEventListener?.("change", handleMotionChange)

  const stop = () => {
    if (!running) return
    suspended = false
    if (reduceMotion || !raf) {
      // No animation loop (reduced motion): blank immediately.
      running = false
      fade = 0
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    // Otherwise fade out over FADE seconds, then the loop stops itself.
    fadingOut = true
  }

  return {
    start() {
      // If a fade-out is in progress, reverse it — rays resume rising.
      if (running && !fadingOut) return
      running = true
      fadingOut = false
      refreshTheme()
      if (document.hidden) {
        suspended = true
        return
      }
      if (reduceMotion) {
        fade = 1
        draw(7) // static frame for prefers-reduced-motion
        return
      }
      if (!raf) {
        fade = 0
        t0 = performance.now()
        lastNow = performance.now()
        raf = requestAnimationFrame(loop)
      }
    },
    stop,
    destroy() {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      running = false
      fadingOut = false
      fade = 0
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (themeObserver) themeObserver.disconnect()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      motionQuery?.removeEventListener?.("change", handleMotionChange)
      if (themeTimer) {
        clearTimeout(themeTimer)
        themeTimer = 0
      }
      ro.disconnect()
    },
  }
}
