import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { BarChart3, Brain, Bug, Cable, Palette, Smartphone, Users, X } from "lucide-react"
import { Tabs, TabsContent } from "./ui/tabs"
import { cn } from "../lib/utils"
import { getStoredUser } from "../api/client"

const ConnectionsTab = lazy(() => import("./connections/ConnectionsTab"))
const AppearanceTab = lazy(() => import("./connections/AppearanceTab"))
const DevTab = lazy(() => import("./connections/DevTab"))
const MemoryTab = lazy(() => import("./MemoryTab"))
const UserManagementBody = lazy(() =>
  import("./UserManagementDialog").then((module) => ({ default: module.UserManagementBody })),
)
const UsagePanel = lazy(() => import("./UsagePanel"))
const MobileFeaturesTab = lazy(() => import("./MobileFeaturesTab"))


interface SettingsPageProps {
  open: boolean
  onClose: () => void
}

export default function SettingsPage({ open, onClose }: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState("connections")
  const user = getStoredUser()
  const isAdmin = user?.role === "admin"

  const navItems = [
    { value: "connections", label: "Connections", Icon: Cable },
    { value: "appearance", label: "Appearance", Icon: Palette },
    { value: "usage", label: "Usage", Icon: BarChart3 },
    { value: "mobile", label: "Mobile", Icon: Smartphone },
    ...(isAdmin ? [{ value: "users", label: "Users", Icon: Users }] : []),
    { value: "dev", label: "Dev", Icon: Bug },
    { value: "memory", label: "Memory & skills", Icon: Brain },
  ]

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

  const renderNavButton = (item: (typeof navItems)[number]) => (
    <button
      key={item.value}
      type="button"
      onClick={() => setActiveTab(item.value)}
      className={cn(
        "flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition-colors",
        activeTab === item.value
          ? "bg-card/70 text-accent-text shadow-sm"
          : "text-muted-foreground hover:bg-card/40 hover:text-foreground",
      )}
    >
      <item.Icon className="size-3.5 shrink-0" />
      {item.label}
    </button>
  )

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
            className="fixed inset-4 md:inset-x-auto md:inset-y-6 md:left-[12%] md:right-[12%] z-50 mx-auto flex max-w-5xl flex-col overflow-hidden rounded-2xl glass-solid shadow-2xl"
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
                <Palette className="size-4 text-accent-text" />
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
              {/* Mobile: horizontal scroll nav */}
              <div className="md:hidden border-b border-border/20 px-4 py-2 shrink-0">
                <div className="flex gap-1 overflow-x-auto scroll-container">
                  {navItems.map(renderNavButton)}
                </div>
              </div>

              <div className="flex flex-1 overflow-hidden">
                {/* Desktop: left rail */}
                <nav className="hidden md:flex w-48 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border/20 p-3">
                  {navItems.map(renderNavButton)}
                </nav>

                {/* Tab content */}
                <div className="flex-1 overflow-y-auto px-6 py-4 scroll-container">
                  <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading settings…</div>}>
                    <TabsContent value="connections" className="mt-0">
                      <ConnectionsTab />
                    </TabsContent>
                    <TabsContent value="appearance" className="mt-0">
                      <AppearanceTab onClose={onClose} />
                    </TabsContent>
                    <TabsContent value="usage" className="mt-0">
                      <UsagePanel embedded defaultTab="overview" onClose={onClose} />
                    </TabsContent>
                    <TabsContent value="mobile" className="mt-0">
                      <MobileFeaturesTab />
                    </TabsContent>
                    {isAdmin && (
                      <TabsContent value="users" className="mt-0">
                        {user && <UserManagementBody currentUserId={user.user_id} />}
                      </TabsContent>
                    )}
                    <TabsContent value="dev" className="mt-0">
                      <DevTab />
                    </TabsContent>
                    <TabsContent value="memory" className="mt-0 flex h-full flex-col">
                      <MemoryTab />
                    </TabsContent>
                  </Suspense>
                </div>
              </div>
            </Tabs>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
