import { useEffect, useRef, type RefObject } from "react"

/**
 * Keyboard support for hand-rolled dropdown menus (project idiom, mirroring
 * SlashCommandMenu). While `enabled`:
 * - Escape closes the menu,
 * - ArrowUp/ArrowDown/Home/End move focus among the menu's buttons,
 * - focus lands on the first item when the menu opens,
 * - focus returns to the previously focused element (the trigger) on close.
 */
export function useMenuKeyboard(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  enabled: boolean,
  autoFocus = true,
): void {
  const restoreTo = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!enabled) return undefined

    restoreTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return
      const root = ref.current
      if (!root) return
      const items = Array.from(root.querySelectorAll<HTMLElement>("button:not([disabled])"))
      if (items.length === 0) return
      event.preventDefault()
      const current = items.indexOf(document.activeElement as HTMLElement)
      let next: number
      if (event.key === "Home") next = 0
      else if (event.key === "End") next = items.length - 1
      else if (event.key === "ArrowDown") next = current < 0 || current === items.length - 1 ? 0 : current + 1
      else next = current <= 0 ? items.length - 1 : current - 1
      items[next]?.focus()
    }

    document.addEventListener("keydown", handler, true)
    const raf = requestAnimationFrame(() => {
      if (autoFocus) ref.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus()
    })

    return () => {
      document.removeEventListener("keydown", handler, true)
      cancelAnimationFrame(raf)
      restoreTo.current?.focus?.()
      restoreTo.current = null
    }
  }, [enabled, onClose, ref, autoFocus])
}
