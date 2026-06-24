import { useState, useEffect, useRef, useCallback } from "react"
import { createPortal } from "react-dom"
import { motion, AnimatePresence } from "framer-motion"
import {
  Slash,
  Brain,
  Pen,
  Target,
  MessageSquare,
  Info,
  Activity,
} from "lucide-react"
import { cn } from "@/lib/utils"

interface SlashCommand {
  command: string
  description: string
  icon: React.ReactNode
}

interface SlashCommandMenuProps {
  isOpen: boolean
  searchText: string
  onSelect: (command: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>
}

const COMMANDS: SlashCommand[] = [
  {
    command: "/reasoning",
    description: "Set reasoning mode for next response",
    icon: <Brain className="size-4 text-emerald-400" />,
  },
  {
    command: "/personality",
    description: "Set assistant personality",
    icon: <MessageSquare className="size-4 text-sky-400" />,
  },
  {
    command: "/goal",
    description: "Set a goal for the conversation",
    icon: <Target className="size-4 text-amber-400" />,
  },
  {
    command: "/background",
    description: "Set background context",
    icon: <Info className="size-4 text-violet-400" />,
  },
  {
    command: "/usage",
    description: "Show session token usage stats",
    icon: <Activity className="size-4 text-rose-400" />,
  },
  {
    command: "/stop",
    description: "Stop the current response",
    icon: <Slash className="size-4 text-red-400" />,
  },
  {
    command: "/steer",
    description: "Send a steering instruction",
    icon: <Pen className="size-4 text-orange-400" />,
  },
  {
    command: "/edit",
    description: "Edit the last message",
    icon: <Pen className="size-4 text-cyan-400" />,
  },
]

const PANEL_WIDTH = 300
const PANEL_MAX_H = 320
const GAP = 8

const menuVariants = {
  hidden: { opacity: 0, y: 6, scale: 0.96 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.15, ease: "easeOut" },
  },
  exit: {
    opacity: 0,
    y: 4,
    scale: 0.97,
    transition: { duration: 0.1, ease: "easeIn" },
  },
}

const itemVariants = {
  hidden: { opacity: 0, x: -6 },
  visible: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: { delay: i * 0.025, duration: 0.12 },
  }),
}

export default function SlashCommandMenu({
  isOpen,
  searchText,
  onSelect,
  inputRef,
}: SlashCommandMenuProps) {
  const [style, setStyle] = useState<React.CSSProperties>({})
  const [highlightedIdx, setHighlightedIdx] = useState(0)
  const panelRef = useRef<HTMLDivElement>(null)

  const filtered = COMMANDS.filter((cmd) =>
    cmd.command.toLowerCase().includes(searchText.toLowerCase()),
  )

  // Recalculate position when open or search changes
  const calcPos = useCallback(() => {
    if (!inputRef.current) return
    const r = inputRef.current.getBoundingClientRect()
    const spaceAbove = r.top
    const panelH = Math.min(
      filtered.length * 48 + 16,
      PANEL_MAX_H,
    )
    const above = spaceAbove > panelH + GAP + 40

    let left = r.left + 8
    if (left + PANEL_WIDTH > window.innerWidth - 12) {
      left = window.innerWidth - PANEL_WIDTH - 12
    }
    if (left < 8) left = 8

    setStyle({
      position: "fixed",
      ...(above
        ? { bottom: window.innerHeight - r.top + GAP }
        : { top: r.bottom + GAP }),
      left,
      zIndex: 9999,
    })
  }, [inputRef, filtered.length])

  // Reset highlight and reposition when search/filtered changes
  useEffect(() => {
    setHighlightedIdx(0)
    if (isOpen) calcPos()
  }, [searchText, isOpen, calcPos])

  // Recalculate on scroll/resize while open
  useEffect(() => {
    if (!isOpen) return
    calcPos()
    const onScroll = () => calcPos()
    const onResize = () => calcPos()
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", onResize)
    return () => {
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", onResize)
    }
  }, [isOpen, calcPos])

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return
    const close = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        // Allow the click to propagate first (e.g. to close the menu)
        // We don't call onSelect here - just let the parent handle it
      }
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [isOpen])

  // Keyboard navigation handler — returns actions the parent can use
  // or we handle arrow key events internally via a document listener
  useEffect(() => {
    if (!isOpen || filtered.length === 0) return

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault()
          e.stopPropagation()
          setHighlightedIdx((prev) =>
            prev < filtered.length - 1 ? prev + 1 : 0,
          )
          break
        }
        case "ArrowUp": {
          e.preventDefault()
          e.stopPropagation()
          setHighlightedIdx((prev) =>
            prev > 0 ? prev - 1 : filtered.length - 1,
          )
          break
        }
        case "Enter": {
          e.preventDefault()
          e.stopPropagation()
          const cmd = filtered[highlightedIdx]
          if (cmd) onSelect(cmd.command)
          break
        }
        case "Escape": {
          e.preventDefault()
          e.stopPropagation()
          // The parent handles closing via isOpen; we just signal by selecting empty
          onSelect("")
          break
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [isOpen, filtered, highlightedIdx, onSelect])

  // Scroll highlighted item into view
  useEffect(() => {
    if (!panelRef.current || filtered.length === 0) return
    const items = panelRef.current.querySelectorAll<HTMLButtonElement>(
      "[data-slash-item]",
    )
    const target = items[highlightedIdx]
    if (target) {
      target.scrollIntoView({ block: "nearest", behavior: "smooth" })
    }
  }, [highlightedIdx, filtered.length])

  if (!isOpen || filtered.length === 0) return null

  return createPortal(
    <AnimatePresence>
      {isOpen && filtered.length > 0 && (
        <motion.div
          ref={panelRef}
          variants={menuVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className={cn(
            "glass rounded-xl overflow-hidden border border-border/40 backdrop-blur-xl",
            "shadow-2xl shadow-black/30",
          )}
          style={{
            ...style,
            width: PANEL_WIDTH,
            maxHeight: PANEL_MAX_H,
            borderRadius: 12,
            overflowY: "auto",
          }}
        >
          {/* Header */}
          <div
            className="sticky top-0 z-10 px-3 py-2 border-b border-border/30"
            style={{
              background:
                "color-mix(in oklch, var(--popover) 70%, transparent)",
              backdropFilter: "blur(20px) saturate(180%)",
              WebkitBackdropFilter: "blur(20px) saturate(180%)",
            }}
          >
            <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70">
              Commands
            </span>
          </div>

          {/* Command list */}
          <div className="py-1">
            {filtered.map((cmd, i) => {
              const isHighlighted = i === highlightedIdx
              return (
                <motion.button
                  key={cmd.command}
                  data-slash-item
                  variants={itemVariants}
                  initial="hidden"
                  animate="visible"
                  custom={i}
                  type="button"
                  onClick={() => onSelect(cmd.command)}
                  onMouseEnter={() => setHighlightedIdx(i)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors duration-75",
                    isHighlighted
                      ? "bg-accent/50"
                      : "hover:bg-accent/20",
                  )}
                  style={{
                    border: "none",
                    cursor: "pointer",
                    borderRadius: 0,
                  }}
                >
                  {/* Highlight indicator bar */}
                  <div
                    className={cn(
                      "w-0.5 shrink-0 rounded-full transition-all duration-100",
                      isHighlighted
                        ? "h-5 bg-primary"
                        : "h-0 bg-transparent",
                    )}
                  />

                  {/* Icon */}
                  <span className="flex shrink-0 items-center justify-center">
                    {cmd.icon}
                  </span>

                  {/* Text */}
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        isHighlighted
                          ? "text-foreground"
                          : "text-foreground/80",
                      )}
                    >
                      {cmd.command}
                    </span>
                    <span
                      className={cn(
                        "text-[11px] leading-tight",
                        isHighlighted
                          ? "text-muted-foreground/90"
                          : "text-muted-foreground/60",
                      )}
                    >
                      {cmd.description}
                    </span>
                  </div>
                </motion.button>
              )
            })}
          </div>

          {/* Footer hint */}
          <div
            className="sticky bottom-0 px-3 py-1.5 border-t border-border/20"
            style={{
              background:
                "color-mix(in oklch, var(--popover) 60%, transparent)",
              backdropFilter: "blur(12px) saturate(180%)",
              WebkitBackdropFilter: "blur(12px) saturate(180%)",
            }}
          >
            <span className="text-[10px] text-muted-foreground/40">
              <kbd className="mx-0.5 rounded border border-border/30 px-1 py-0.5 text-[9px] font-mono">
                ↑↓
              </kbd>{" "}
              navigate{" "}
              <kbd className="mx-0.5 rounded border border-border/30 px-1 py-0.5 text-[9px] font-mono">
                ↵
              </kbd>{" "}
              select{" "}
              <kbd className="mx-0.5 rounded border border-border/30 px-1 py-0.5 text-[9px] font-mono">
                esc
              </kbd>{" "}
              close
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
