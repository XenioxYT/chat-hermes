import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Brain, ChevronDown, Loader2 } from "lucide-react"
import { AnimatePresence, motion } from "framer-motion"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"

export type ReasoningLevel = "off" | "low" | "medium" | "high" | "xhigh" | "max"

interface ReasoningPickerProps {
  currentLevel: ReasoningLevel
  onReasoningChange: (level: ReasoningLevel) => void
  changing?: boolean
  disabled?: boolean
}

const LEVELS: Array<{ value: ReasoningLevel; label: string; description: string; iconClass: string; color: string }> = [
  { value: "off", label: "Off", description: "No reasoning effort", iconClass: "text-sky-400", color: "#38bdf8" },
  { value: "low", label: "Low", description: "Quick reasoning", iconClass: "text-teal-400", color: "#2dd4bf" },
  { value: "medium", label: "Medium", description: "Balanced reasoning", iconClass: "text-emerald-400", color: "#34d399" },
  { value: "high", label: "High", description: "Thorough reasoning", iconClass: "text-orange-400", color: "#fb923c" },
  { value: "xhigh", label: "XHigh", description: "Very thorough reasoning", iconClass: "text-rose-500", color: "#f43f5e" },
  { value: "max", label: "Max", description: "Maximum reasoning effort", iconClass: "text-purple-400", color: "#c084fc" },
]

const POPUP_WIDTH = 328
const POPUP_GAP = 8
const VIEWPORT_MARGIN = 8

export default function ReasoningPicker({
  currentLevel,
  onReasoningChange,
  changing = false,
  disabled = false,
}: ReasoningPickerProps) {
  const [open, setOpen] = useState(false)
  const [draftIndex, setDraftIndex] = useState(() => Math.max(0, LEVELS.findIndex((level) => level.value === currentLevel)))
  const [position, setPosition] = useState<{ top: number; left: number; placement: "above" | "below" } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const currentIndex = Math.max(0, LEVELS.findIndex((level) => level.value === currentLevel))
  const draftLevel = LEVELS[draftIndex] || LEVELS[currentIndex]
  const fillPercent = (draftIndex / (LEVELS.length - 1)) * 100
  const draftColor = draftLevel.color

  useEffect(() => {
    if (!open) return
    setDraftIndex(currentIndex)
  }, [open, currentIndex])

  const calculatePosition = (panelHeight = 188) => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const fitsBelow = rect.bottom + POPUP_GAP + panelHeight <= window.innerHeight - VIEWPORT_MARGIN
    const fitsAbove = rect.top - POPUP_GAP - panelHeight >= VIEWPORT_MARGIN
    const placement = !fitsBelow && fitsAbove ? "above" : "below"
    const preferredTop = placement === "above"
      ? rect.top - POPUP_GAP - panelHeight
      : rect.bottom + POPUP_GAP
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - panelHeight - VIEWPORT_MARGIN)
    const top = Math.min(Math.max(VIEWPORT_MARGIN, preferredTop), maxTop)
    const rawLeft = rect.right - POPUP_WIDTH
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - POPUP_WIDTH - VIEWPORT_MARGIN)
    const left = Math.min(Math.max(VIEWPORT_MARGIN, rawLeft), maxLeft)
    setPosition((previous) => (
      previous && previous.top === top && previous.left === left && previous.placement === placement
        ? previous
        : { top, left, placement }
    ))
  }

  const openPicker = () => {
    calculatePosition()
    setDraftIndex(currentIndex)
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const closeOnOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const closeOnScroll = (event: Event) => {
      if (!popupRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const updatePosition = () => calculatePosition(popupRef.current?.getBoundingClientRect().height)
    document.addEventListener("mousedown", closeOnOutside)
    window.addEventListener("scroll", closeOnScroll, true)
    window.addEventListener("resize", updatePosition)
    return () => {
      document.removeEventListener("mousedown", closeOnOutside)
      window.removeEventListener("scroll", closeOnScroll, true)
      window.removeEventListener("resize", updatePosition)
    }
  }, [open, currentIndex])

  // Measure the rendered panel so the final coordinates account for its real height.
  useLayoutEffect(() => {
    if (!open || !popupRef.current) return
    calculatePosition(popupRef.current.getBoundingClientRect().height)
  }, [open, draftIndex])

  const commit = () => {
    const level = LEVELS[draftIndex]?.value
    if (!level) return
    setOpen(false)
    if (level !== currentLevel) onReasoningChange(level)
  }

  const handleSliderKeyUp = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "Escape") {
      if (event.key === "Escape") {
        setDraftIndex(currentIndex)
        setOpen(false)
      } else {
        commit()
      }
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled || changing}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPicker())}
        title={`Reasoning: ${LEVELS[currentIndex].label}. Click to change.`}
        className={cn(
          "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent px-2 text-xs font-medium text-muted-foreground/80 transition-[background-color,color] outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50",
          open && "bg-muted text-foreground",
        )}
      >
        {changing ? <Loader2 className="size-3.5 animate-spin" /> : <Brain className={cn("size-3.5", LEVELS[currentIndex].iconClass)} />}
        <span className="hidden h-3.5 items-center leading-none sm:inline-flex">{LEVELS[currentIndex].label}</span>
        <ChevronDown className={cn("size-3 opacity-60 transition-transform", open && "rotate-180")} />
      </button>

      {position && createPortal(
        <AnimatePresence>
          {open && (
          <motion.div
            key="reasoning-picker-panel"
            ref={popupRef}
            role="dialog"
            aria-label="Reasoning effort"
            initial={{ opacity: 0, y: position.placement === "above" ? 6 : -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: position.placement === "above" ? 4 : -4, scale: 0.97 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="fixed z-[100] max-h-[calc(100vh-1rem)] w-[328px] overflow-y-auto rounded-xl border border-border/60 bg-card/95 p-4 shadow-2xl backdrop-blur-xl"
            style={{
              top: position.top,
              left: position.left,
              transformOrigin: position.placement === "above" ? "bottom right" : "top right",
            }}
          >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-foreground">Reasoning effort</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">Drag the slider, then release to save</div>
            </div>
            <motion.div
              key={draftLevel.value}
              initial={{ opacity: 0, y: 3 }}
              animate={{
                opacity: 1,
                y: 0,
                color: draftColor,
                backgroundColor: `${draftColor}1a`,
              }}
              className="rounded-md px-2 py-1 text-xs font-semibold"
            >
              {draftLevel.label}
            </motion.div>
          </div>

          <div className="relative mt-5 px-1">
            <div className="relative h-2 rounded-full bg-muted">
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                animate={{
                  width: `${fillPercent}%`,
                  backgroundColor: draftColor,
                  boxShadow: fillPercent > 0 ? `0 0 12px ${draftColor}44` : "none",
                }}
                transition={{
                  width: { type: "spring", stiffness: 500, damping: 35 },
                  backgroundColor: { duration: 0.16 },
                  boxShadow: { duration: 0.16 },
                }}
              />
              <motion.div
                className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card"
                animate={{
                  left: `${fillPercent}%`,
                  borderColor: draftColor,
                  boxShadow: `0 4px 10px ${draftColor}55`,
                }}
                transition={{
                  left: { type: "spring", stiffness: 500, damping: 35 },
                  borderColor: { duration: 0.16 },
                  boxShadow: { duration: 0.16 },
                }}
              />
              <input
                type="range"
                min={0}
                max={LEVELS.length - 1}
                step={1}
                value={draftIndex}
                aria-label="Reasoning effort level"
                onChange={(event) => setDraftIndex(Number(event.target.value))}
                onPointerUp={commit}
                onKeyUp={handleSliderKeyUp}
                className="absolute inset-x-0 -top-2 h-6 w-full cursor-pointer opacity-0"
              />
            </div>
            <div className="mt-3 flex justify-between text-[10px] text-muted-foreground">
              {LEVELS.map((level, index) => (
                <motion.span
                  key={level.value}
                  animate={{ color: index === draftIndex ? draftColor : undefined }}
                  className={cn("w-10 text-center transition-colors", index === draftIndex ? "font-semibold" : "")}
                >
                  {level.label}
                </motion.span>
              ))}
            </div>
          </div>

          <motion.div
            key={`${draftLevel.value}-description`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, borderColor: `${draftColor}55` }}
            className="mt-4 rounded-lg border border-transparent bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground"
          >
            {draftLevel.description}. Changes are saved globally and apply to the next turn.
          </motion.div>
          </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
