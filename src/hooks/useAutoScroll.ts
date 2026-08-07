import { useCallback, useEffect, useRef, useState } from "react"

/**
 * useAutoScroll — manages chat scroll behaviour.
 *
 * Mirrors the reasoning-disclosure panel's proven mechanism (ThinkingBody in
 * MessageList.tsx), which the user confirmed behaves correctly:
 *
 *  - Direct, synchronous `scrollTop` assignment — never `scrollTo`, so CSS
 *    `scroll-behavior` can never animate a snap, and never rAF-deferred, so
 *    the pin lands before the browser paints (no visible drift/jitter frame
 *    while streaming).
 *  - A ResizeObserver on the content wrapper re-pins to the bottom whenever
 *    the content grows while the user is pinned. RO callbacks run after
 *    layout but before paint, so this is a pre-paint pin that also catches
 *    async growth (images, KaTeX, code blocks, entrance animations).
 *  - A programmatic-scroll flag suppresses ONLY the scroll event fired by
 *    our own assignment. A genuine user scroll always updates sticky
 *    immediately — no time-window suppression, so the view can never be
 *    yanked back down after the user scrolls up.
 *
 * Behaviour contract (same as the reasoning panel):
 *  - At the bottom: stays pinned to the very bottom as content streams in.
 *  - Scrolled up: stays EXACTLY where the user left it; a "new messages"
 *    banner appears instead of auto-following.
 *  - Scroll back to the bottom: following resumes immediately.
 */

// How close to the bottom (px) still counts as "at the bottom". Kept tight
// (matching the reasoning panel's 12px) so any real scroll-up stops
// following — the old 140px value created a "yank zone" where a small
// scroll-up was still treated as being at the bottom and the next stream
// chunk snapped the view back down.
const NEAR_BOTTOM_PX = 16

export function useAutoScroll() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const sticky = useRef(true)
  const [showBanner, setShowBanner] = useState(false)
  // Suppresses the single scroll event caused by our own scrollTop
  // assignment, so it never flips sticky off. Set before each programmatic
  // snap, consumed (and cleared) by the next scroll event — mirrors
  // ThinkingBody's isProgrammaticScrollRef.
  const programmaticRef = useRef(false)
  // Short window used ONLY by pauseSticky (older-messages prepend), so the
  // ResizeObserver does not flash the banner while the height-compensation
  // scroll lands. Stream snaps use the programmatic flag, not this window.
  const suppressUntil = useRef(0)
  const prevContentHeight = useRef(0)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isNearBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return true
    return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }, [])

  // Hard, synchronous snap to the true bottom.
  const snap = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    programmaticRef.current = true
    el.scrollTop = el.scrollHeight
  }, [])

  // Banner click — smooth glide to the bottom. Deliberately does NOT set the
  // programmatic flag: the glide's scroll events re-compute sticky, and the
  // view lands at the bottom (re-attaching) instead of being suppressed.
  const snapSmooth = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
  }, [])

  // Scroll listener: only genuine user scrolls update sticky.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    const handler = () => {
      if (Date.now() < suppressUntil.current) return
      if (programmaticRef.current) {
        programmaticRef.current = false
        return
      }
      const atBottom = isNearBottom()
      sticky.current = atBottom
      if (atBottom) setShowBanner(false)
    }
    el.addEventListener("scroll", handler, { passive: true })
    return () => el.removeEventListener("scroll", handler)
  }, [isNearBottom])

  const pauseSticky = useCallback(() => {
    sticky.current = false
    suppressUntil.current = Date.now() + 350
  }, [])

  // ResizeObserver on the content wrapper (NOT the scroll container — a
  // fixed-height scroll container never resizes itself, but its content
  // wrapper grows as messages stream in). Whenever the content grows while
  // sticky, re-pin synchronously; RO callbacks run after layout, before
  // paint, so there is no visible drift frame.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === "undefined") return

    const target = el.firstElementChild ?? el
    prevContentHeight.current = el.scrollHeight
    const ro = new ResizeObserver(() => {
      if (Date.now() < suppressUntil.current) return
      const height = el.scrollHeight
      const grew = height > prevContentHeight.current
      prevContentHeight.current = height
      if (sticky.current) {
        if (grew) snap()
      } else if (!isNearBottom()) {
        setShowBanner(true)
      }
    })
    ro.observe(target)
    return () => ro.disconnect()
  }, [snap, isNearBottom])

  // Called on every streaming chunk. Runs before React renders the new
  // chunk, so a direct snap here would target the stale height — the
  // ResizeObserver above is the real pre-paint pin. This rAF is a fallback
  // for the rare case where content changes without a height change.
  const onContent = useCallback(() => {
    if (!sticky.current) {
      if (!isNearBottom()) setShowBanner(true)
      return
    }
    requestAnimationFrame(() => {
      if (sticky.current) snap()
    })
  }, [snap, isNearBottom])

  const clearBanner = useCallback(() => setShowBanner(false), [])

  /**
   * Hard scroll to the bottom — used when the user sends a message or
   * selects a conversation. Forces sticky on and re-snaps once more after a
   * short delay so images/code/math that change height after first paint
   * still land correctly.
   */
  const scrollToBottom = useCallback(() => {
    sticky.current = true
    setShowBanner(false)
    if (settleTimer.current) clearTimeout(settleTimer.current)
    snap()
    settleTimer.current = setTimeout(() => {
      if (sticky.current) snap()
    }, 140)
  }, [snap])

  /** Banner click — smooth glide to the bottom and re-enable sticky. */
  const jumpDown = useCallback(() => {
    sticky.current = true
    setShowBanner(false)
    snapSmooth()
  }, [snapSmooth])

  useEffect(() => {
    return () => {
      if (settleTimer.current) clearTimeout(settleTimer.current)
    }
  }, [])

  return { scrollRef, showBanner, onContent, clearBanner, jumpDown, scrollToBottom, pauseSticky }
}
