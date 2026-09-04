import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { AnimatePresence, MotionConfig } from "framer-motion"
import LoginPage from "./components/LoginPage"
import ChatPage from "./components/ChatPage"
import LegalPage from "./components/LegalPage"
import DesktopPage from "./components/DesktopPage"
import { connectProcessEvents, isLoggedIn } from "./api/client"
import { useModelMetaInit } from "./api/modelsDev"
import { useThemeSettings } from "./components/theme/ThemeProvider"

const SettingsPage = lazy(() => import("./components/SettingsPage"))
const ActivityPanel = lazy(() => import("./components/ActivityPanel"))

export default function App() {
  const [loggedIn, setLoggedIn] = useState(isLoggedIn)
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showActivity, setShowActivity] = useState(false)
  const [showDesktop, setShowDesktop] = useState(false)
  const [activityUnread, setActivityUnread] = useState(0)
  const { reducedMotion } = useThemeSettings()

  // Prime the Models.dev API cache on startup
  useModelMetaInit()

  const handleAuthChange = () => {
    setLoggedIn(isLoggedIn())
    if (!isLoggedIn()) setShowDesktop(false)
  }

  useEffect(() => {
    window.addEventListener("auth-changed", handleAuthChange)
    return () => window.removeEventListener("auth-changed", handleAuthChange)
  }, [])

  // Keep one process-event connection for the whole authenticated workspace.
  // Individual panels can open and close without dropping background work
  // notifications or creating duplicate EventSource connections.
  useEffect(() => {
    if (!loggedIn) return undefined
    const connection = connectProcessEvents((event) => {
      setActivityUnread((value) => value + 1)
      window.dispatchEvent(new CustomEvent("hermes:activity-event", { detail: event }))
    })
    return () => connection.abort()
  }, [loggedIn])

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
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="min-w-0 flex-1">
            <ChatPage
              pendingSessionId={pendingSessionId}
              onSessionOpened={handleSessionOpened}
              onToggleSettings={() => setShowSettings((v) => !v)}
              onToggleActivity={() => setShowActivity((v) => !v)}
              onToggleDesktop={() => {
                setShowSettings(false)
                setShowActivity(false)
                setShowDesktop(true)
              }}
              activityUnread={activityUnread}
            />
          </div>
          <AnimatePresence initial={false}>
            {showDesktop && (
              <DesktopPage onClose={() => setShowDesktop(false)} />
            )}
          </AnimatePresence>
        </div>

        {/* Settings overlay */}
        <Suspense fallback={null}>
          <SettingsPage
            open={showSettings}
            onClose={() => setShowSettings(false)}
          />
        </Suspense>
        <Suspense fallback={null}>
          <ActivityPanel
            open={showActivity}
            onClose={() => setShowActivity(false)}
            onOpenSession={(sessionId) => setPendingSessionId(sessionId)}
            onUnreadChange={setActivityUnread}
          />
        </Suspense>
      </div>
    </MotionConfig>
  )
}
