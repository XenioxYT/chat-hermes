import { useCallback, useEffect, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import LoginPage from "./components/LoginPage"
import ChatPage from "./components/ChatPage"
import SettingsPage from "./components/SettingsPage"
import { isLoggedIn, fetchUserSettings } from "./api/client"

const ACCENT_VARS = [
  "--primary", "--ring", "--sidebar-primary", "--sidebar-ring", "--chart-1",
]

export default function App() {
  const [loggedIn, setLoggedIn] = useState(isLoggedIn)
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    document.documentElement.classList.toggle(
      "dark",
      localStorage.getItem("webchat_theme") === "dark",
    )
  }, [])

  // Load user settings on mount (accent colour, theme)
  useEffect(() => {
    if (!loggedIn) return
    fetchUserSettings()
      .then((settings) => {
        if (settings.accent_color) {
          ACCENT_VARS.forEach((v) =>
            document.documentElement.style.setProperty(
              v,
              `oklch(${settings.accent_color})`,
            ),
          )
        }
        if (settings.theme) {
          document.documentElement.classList.toggle("dark", settings.theme === "dark")
          localStorage.setItem("webchat_theme", settings.theme)
        }
      })
      .catch(() => {
        // No saved settings — use defaults
      })
  }, [loggedIn])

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

  if (!loggedIn) {
    return <LoginPage onLoginSuccess={handleAuthChange} />
  }

  return (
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
      <SettingsPage
        open={showSettings}
        onClose={() => setShowSettings(false)}
      />
    </div>
  )
}
