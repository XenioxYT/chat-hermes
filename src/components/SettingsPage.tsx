import { useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Bug, Cable, Palette, X } from "lucide-react"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs"
import ConnectionsTab from "./connections/ConnectionsTab"
import AppearanceTab from "./connections/AppearanceTab"
import DevTab from "./connections/DevTab"


interface SettingsPageProps {
  open: boolean
  onClose: () => void
}

export default function SettingsPage({ open, onClose }: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState("connections")

  const dialogRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  // Settings are loaded once by ThemeProvider. Keep this overlay responsible
  // only for dialog focus and keyboard behaviour.
  useEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement as HTMLElement | null
    const focusDialog = window.setTimeout(() => dialogRef.current?.focus(), 0)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== "Tab" || !dialogRef.current) return
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      ))
      if (focusable.length === 0) {
        event.preventDefault()
        dialogRef.current.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      window.clearTimeout(focusDialog)
      document.removeEventListener("keydown", handleKeyDown)
      returnFocusRef.current?.focus()
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
            onClick={onClose}
          />

          {/* Settings panel */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-4 md:inset-x-auto md:inset-y-6 md:left-[12%] md:right-[12%] z-50 flex flex-col glass-heavy rounded-2xl overflow-hidden max-w-3xl mx-auto"
            onClick={(e) => e.stopPropagation()}
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-dialog-title"
            tabIndex={-1}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-border/30 shrink-0">
              <div className="flex items-center gap-2">
                <Palette className="size-4 text-primary" />
                <span id="settings-dialog-title" className="text-sm font-semibold">Settings</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="flex items-center justify-center size-7 rounded-lg text-muted-foreground/60 hover:text-muted-foreground hover:bg-card/60 transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Tabs */}
            <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col overflow-hidden">
              <div className="px-6 pt-3 shrink-0">
                <TabsList className="w-full justify-start gap-0 bg-transparent h-auto p-0 border-b border-border/20 rounded-none">
                  <TabsTrigger
                    value="connections"
                    className="flex items-center gap-1.5 rounded-t-lg rounded-b-none px-4 py-2 text-xs font-medium data-[state=active]:bg-card/40 data-[state=active]:shadow-none border-b-2 border-transparent data-[state=active]:border-primary transition-all"
                  >
                    <Cable className="size-3.5" />
                    Connections
                  </TabsTrigger>
                  <TabsTrigger
                    value="appearance"
                    className="flex items-center gap-1.5 rounded-t-lg rounded-b-none px-4 py-2 text-xs font-medium data-[state=active]:bg-card/40 data-[state=active]:shadow-none border-b-2 border-transparent data-[state=active]:border-primary transition-all"
                  >
                    <Palette className="size-3.5" />
                    Appearance
                  </TabsTrigger>
                  <TabsTrigger
                    value="dev"
                    className="flex items-center gap-1.5 rounded-t-lg rounded-b-none px-4 py-2 text-xs font-medium data-[state=active]:bg-card/40 data-[state=active]:shadow-none border-b-2 border-transparent data-[state=active]:border-primary transition-all"
                  >
                    <Bug className="size-3.5" />
                    Dev
                  </TabsTrigger>
                </TabsList>
              </div>

              {/* Tab content */}
              <div className="flex-1 overflow-y-auto px-6 py-4 scroll-container">
                <TabsContent value="connections" className="mt-0">
                  <ConnectionsTab />
                </TabsContent>
                <TabsContent value="appearance" className="mt-0">
                  <AppearanceTab onClose={onClose} />
                </TabsContent>
                <TabsContent value="dev" className="mt-0">
                  <DevTab />
                </TabsContent>
              </div>
            </Tabs>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
