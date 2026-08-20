import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { AnimatePresence, MotionConfig, motion } from "framer-motion"
import LoginPage from "./components/LoginPage"
import ChatPage from "./components/ChatPage"
import LegalPage from "./components/LegalPage"
import { isLoggedIn } from "./api/client"
import { useModelMetaInit } from "./api/modelsDev"
import { useThemeSettings } from "./components/theme/ThemeProvider"

const SettingsPage = lazy(() => import("./components/SettingsPage"))

export default function App() {
  const [loggedIn, setLoggedIn] = useState(isLoggedIn)
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const { reducedMotion } = useThemeSettings()

  // Prime the Models.dev API cache on startup
  useModelMetaInit()

  const handleAuthChange = () => {
    setLoggedIn(isLoggedIn())
  }

  useEffect(() => {
    window.addEventListener("auth-changed", handleAuthChange)
    return () => window.removeEventListener("auth-changed", handleAuthChange)
  }, [])

  // Listen for "export to workspace" events
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.sessionId) {
        setPendingSessionId(detail.sessionId)
      }
    }
    window.addEventListener("workspace-open", handler)
    return () => window.removeEventListener("workspace-open", handler)
  }, [])

  const handleSessionOpened = useCallback(() => {
    setPendingSessionId(null)
  }, [])

  // Public legal pages — served by the adapter's SPA fallback (no auth needed).
  // Checked last so all hooks above run unconditionally (Rules of Hooks).
  const pathname = window.location.pathname
  if (pathname === "/privacy" || pathname === "/terms") {
    return <LegalPage kind={pathname === "/privacy" ? "privacy" : "terms"} />
  }

  if (!loggedIn) {
    return (
      <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
        <LoginPage onLoginSuccess={handleAuthChange} />
      </MotionConfig>
    )
  }

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        {/* ── Content ─────────────────────────────────────────────────── */}
        <div className="flex-1 overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key="workspace"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="h-full"
            >
              <ChatPage
                pendingSessionId={pendingSessionId}
                onSessionOpened={handleSessionOpened}
                onToggleSettings={() => setShowSettings((v) => !v)}
              />
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Settings overlay */}
        <Suspense fallback={null}>
          <SettingsPage
            open={showSettings}
            onClose={() => setShowSettings(false)}
          />
        </Suspense>
      </div>
    </MotionConfig>
  )
}
