import { useCallback, useEffect, useRef, useState } from "react"

/**
 * useAutoScroll — manages chat scroll behaviour.
 *
 * Design goals (after the "feels bugged" report):
 *  - When the user is at (or near) the bottom, the view *stays* pinned to the
 *    bottom as content streams in, images load, code blocks expand, etc.
 *  - When the user sends a message, the view jumps all the way down reliably,
 *    even though React hasn't flushed the new DOM yet at call time.
 *  - When the assistant replies while pinned, the view follows to the very
 *    bottom of the final content.
 *  - If the user scrolls up to read history, we stop auto-following and show a
 *    "new messages" banner instead of yanking them back down.
 *
 * The core mechanism is a ResizeObserver on the scroll content: whenever the
 * content height changes and we're in "sticky" mode, we snap to the bottom.
 * This is far more reliable than reacting to discrete stream events, because it
 * also catches asynchronous layout (fonts, images, KaTeX, syntax highlighting).
 */

// How close to the bottom (px) still counts as "at the bottom". Generous so a
// little overscroll / rounding doesn't break stickiness during streaming.
const NEAR_BOTTOM_PX = 140

export function useAutoScroll() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const sticky = useRef(true)
  const [showBanner, setShowBanner] = useState(false)
  // Ignore scroll events for a short window after a programmatic scroll so the
  // browser settling the scroll position doesn't flip sticky off.
  const ignoreScrollUntil = useRef(0)
  const queuedFrame = useRef<number | null>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isNearBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return true
    return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }, [])

  const cancelFrames = useCallback(() => {
    if (queuedFrame.current !== null) {
      cancelAnimationFrame(queuedFrame.current)
      queuedFrame.current = null
    }
  }, [])

  const snap = useCallback((smooth: boolean) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" })
  }, [])

  // All stream updates and resize notifications converge here. At most one
  // layout read/write runs per painted frame.
  const scheduleSnap = useCallback((smooth = false) => {
    if (queuedFrame.current !== null) return
    queuedFrame.current = requestAnimationFrame(() => {
      queuedFrame.current = null
      snap(smooth)
    })
  }, [snap])

  // Track whether the user is near the bottom on every scroll event.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    const handler = () => {
      if (Date.now() < ignoreScrollUntil.current) return
      const atBottom = isNearBottom()
      sticky.current = atBottom
      if (atBottom) setShowBanner(false)
    }
    el.addEventListener("scroll", handler, { passive: true })
    return () => el.removeEventListener("scroll", handler)
  }, [isNearBottom])

  const pauseSticky = useCallback(() => {
    sticky.current = false
    ignoreScrollUntil.current = Date.now() + 600
  }, [])

  // ResizeObserver: whenever the content grows/shrinks while we're sticky,
  // snap straight to the bottom. This is what keeps streaming pinned smoothly.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === "undefined") return

    const target = el.firstElementChild ?? el
    const ro = new ResizeObserver(() => {
      if (Date.now() < ignoreScrollUntil.current) return
      if (sticky.current) {
        scheduleSnap()
      } else if (!isNearBottom()) {
        setShowBanner(true)
      }
    })
    ro.observe(target)
    return () => ro.disconnect()
  }, [scheduleSnap, isNearBottom])

  // Called on every streaming chunk. With the ResizeObserver above this is
  // mostly a fast path, but it also covers the (rare) case where content
  // changes without a measurable size change in the same frame.
  const onContent = useCallback(() => {
    if (!sticky.current) {
      if (!isNearBottom()) setShowBanner(true)
      return
    }
    scheduleSnap()
  }, [scheduleSnap, isNearBottom])

  const clearBanner = useCallback(() => {
    setShowBanner(false)
  }, [])

  /**
   * Hard scroll to the bottom — used when the user sends a message or selects a
   * conversation. Forces sticky on and snaps across several frames + a short
   * delayed pass so it lands at the true bottom even though the new message
   * DOM/layout settles asynchronously.
   */
  const scrollToBottom = useCallback(() => {
    sticky.current = true
    setShowBanner(false)
    ignoreScrollUntil.current = Date.now() + 300

    cancelFrames()
    if (settleTimer.current) clearTimeout(settleTimer.current)

    snap(false)
    scheduleSnap()
    // Late pass for images/code/math that change height after first paint.
    settleTimer.current = setTimeout(() => {
      if (sticky.current) scheduleSnap()
    }, 140)
  }, [cancelFrames, scheduleSnap, snap])

  /** Banner click — smooth glide to the bottom and re-enable sticky. */
  const jumpDown = useCallback(() => {
    sticky.current = true
    setShowBanner(false)
    ignoreScrollUntil.current = Date.now() + 500
    snap(true)
  }, [snap])

  useEffect(() => {
    return () => {
      cancelFrames()
      if (settleTimer.current) clearTimeout(settleTimer.current)
    }
  }, [cancelFrames])

  return { scrollRef, showBanner, onContent, clearBanner, jumpDown, scrollToBottom, pauseSticky }
}
