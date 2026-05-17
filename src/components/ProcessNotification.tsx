import { useState, useCallback } from "react"
import { motion } from "framer-motion"
import { ChevronDown, ChevronRight, FileText, Terminal, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogClose } from "@/components/ui/dialog"
import type { ProcessEvent } from "../api/client"

// ---------------------------------------------------------------------------
// ProcessNotification — bubble/pill component for background process events
// ---------------------------------------------------------------------------

interface ProcessNotificationProps {
  event: ProcessEvent
  onDismiss: () => void
  /** Called when the user permanently removes the pill */
  onRemove: () => void
}

export function ProcessNotification({ event, onDismiss, onRemove }: ProcessNotificationProps) {
  const [mode, setMode] = useState<"bubble" | "pill">("bubble")
  const [dialogOpen, setDialogOpen] = useState(false)

  const commandPreview =
    (event.command || "").length > 80
      ? (event.command || "").slice(0, 77) + "..."
      : event.command || ""

  const isSuccess = event.exit_code === 0
  const statusIcon = isSuccess ? "✅" : "❌"
  const processName = (event.command || "").split("/").pop() || "process"

  const handleDismiss = useCallback(() => {
    setMode("pill")
    onDismiss()
  }, [onDismiss])

  const handleExpand = useCallback(() => {
    setMode("bubble")
  }, [])

  const handleRemove = useCallback(() => {
    onRemove()
  }, [onRemove])

  if (mode === "pill") {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.9 }}
        className="group inline-flex items-center gap-1.5 rounded-full border border-border/40 bg-card/30 px-3 py-1 text-xs backdrop-blur cursor-pointer hover:bg-accent/50 transition-all"
      >
        <button
          type="button"
          onClick={handleExpand}
          className="flex items-center gap-1.5"
          title="Show details"
        >
          <ChevronRight className="size-3 text-muted-foreground" />
          <span className="text-muted-foreground">
            {statusIcon} {processName} — {isSuccess ? "succeeded" : `exited (${event.exit_code})`}
          </span>
        </button>
        <button
          type="button"
          onClick={handleRemove}
          className="ml-1 rounded-full p-0.5 text-muted-foreground/50 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
          title="Remove from view"
        >
          <X className="size-3" />
        </button>
      </motion.div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.95 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      <div
        className={cn(
          "glass rounded-2xl px-4 py-3 shadow-2xl shadow-black/20",
          "mx-auto max-w-3xl",
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted/30">
              <Terminal className="size-4 text-muted-foreground" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span>{statusIcon}</span>
                <span className="truncate">{processName}</span>
                {event.exit_code !== undefined && event.exit_code !== null && (
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[11px] font-mono",
                      isSuccess
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-red-500/10 text-red-600 dark:text-red-400",
                    )}
                  >
                    exit {event.exit_code}
                  </span>
                )}
              </div>
              {commandPreview && (
                <div className="mt-0.5 truncate text-xs text-muted-foreground/70 font-mono">
                  {commandPreview}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {event.output && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setDialogOpen(true)}
                className="gap-1.5 text-xs"
              >
                <FileText className="size-3.5" />
                View
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={handleDismiss}
              title="Collapse to pill"
            >
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={handleRemove}
              title="Remove from view"
            >
              <X className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        </div>

        {/* Output dialog */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-2xl">
            <DialogTitle className="flex items-center gap-2 text-sm font-medium">
              <Terminal className="size-4" />
              {processName} — {isSuccess ? "succeeded" : `exit code ${event.exit_code}`}
            </DialogTitle>
            <div className="max-h-[60vh] overflow-auto rounded-lg bg-muted/30 p-4">
              <pre className="text-xs leading-relaxed font-mono whitespace-pre-wrap">
                {event.output}
              </pre>
            </div>
            <div className="flex justify-end">
              <DialogClose asChild>
                <Button variant="outline" size="sm">
                  Close
                </Button>
              </DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </motion.div>
  )
}
