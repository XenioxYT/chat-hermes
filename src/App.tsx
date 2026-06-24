import { useCallback, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Bot, Layout, Palette } from "lucide-react"
import LoginPage from "./components/LoginPage"
import AgentPage from "./components/AgentPage"
import ChatPage from "./components/ChatPage"
import SettingsPage from "./components/SettingsPage"
import { isLoggedIn, triggerAgentCheckin, fetchUserSettings } from "./api/client"

const ACCENT_VARS = [
  "--primary", "--ring", "--sidebar-primary", "--sidebar-ring", "--chart-1",
]

type Mode = "agent" | "workspace"

const AGENT_POLL_INTERVAL = 5000 // 5 seconds
const AGENT_SESSION = "agent:main"
const LAST_ACTIVE_KEY = "agent_last_active"
const AGENT_TIMESTAMP_KEY = "agent_last_seen_ts"

export default function App() {
  const [loggedIn, setLoggedIn] = useState(isLoggedIn)
  const [mode, setMode] = useState<Mode>(() => {
    return (localStorage.getItem("webchat_mode") as Mode) || "agent"
  })
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null)
  const [agentBadgeCount, setAgentBadgeCount] = useState(0)
  const [showSettings, setShowSettings] = useState(false)
  const lastAgentTsRef = useRef<number>(0)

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

  // Listen for "export to workspace" events from Agent/Chat mode
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.sessionId) {
        setPendingSessionId(detail.sessionId)
        setMode("workspace")
        localStorage.setItem("webchat_mode", "workspace")
      }
    }
    window.addEventListener("workspace-open", handler)
    return () => window.removeEventListener("workspace-open", handler)
  }, [])

  // Page-load check-in: fire after long idle
  useEffect(() => {
    if (!loggedIn) return
    const lastActive = localStorage.getItem(LAST_ACTIVE_KEY)
    const now = Date.now()
    const idleMs = lastActive ? now - parseInt(lastActive) : Infinity
    const idleHours = idleMs / (1000 * 60 * 60)
    localStorage.setItem(LAST_ACTIVE_KEY, String(now))

    // Only check in after 4+ hours idle, or on first visit
    if (idleMs > 4 * 60 * 60 * 1000) {
      triggerAgentCheckin(Math.round(idleHours)).catch(() => {})
    }
  }, [loggedIn])

  // Global agent session polling — runs regardless of active tab
  useEffect(() => {
    if (!loggedIn) return
    // Restore last seen timestamp
    const stored = localStorage.getItem(AGENT_TIMESTAMP_KEY)
    if (stored) lastAgentTsRef.current = parseFloat(stored)

    const poll = async () => {
      try {
        const info = await import("./api/client").then(m => m.fetchAgentSessionInfo())
        if (info.last_timestamp && info.last_timestamp > lastAgentTsRef.current) {
          lastAgentTsRef.current = info.last_timestamp
          localStorage.setItem(AGENT_TIMESTAMP_KEY, String(info.last_timestamp))
          // Only show badge if not on agent tab
          if (mode !== "agent") {
            setAgentBadgeCount((c) => c + 1)
          }
        }
      } catch {
        // Silently retry
      }
    }

    poll() // initial check
    const interval = setInterval(poll, AGENT_POLL_INTERVAL)
    return () => clearInterval(interval)
  }, [loggedIn, mode])

  const handleModeChange = (newMode: Mode) => {
    setMode(newMode)
    localStorage.setItem("webchat_mode", newMode)
    // Clear agent badge when switching to agent tab
    if (newMode === "agent") {
      setAgentBadgeCount(0)
    }
    // Clean URL — Agent mode shouldn't carry workspace session hashes
    if (newMode === "agent") {
      window.history.replaceState(null, "", "/")
    }
  }

  const handleSessionOpened = useCallback(() => {
    setPendingSessionId(null)
  }, [])

  if (!loggedIn) {
    return <LoginPage onLoginSuccess={handleAuthChange} />
  }

  const tabs = [
    {
      id: "agent" as Mode,
      label: "Agent",
      icon: Bot,
      description: "Persistent agent session — proactive messages land here",
    },
    {
      id: "workspace" as Mode,
      label: "Workspace",
      icon: Layout,
      description: "Persistent session for complex multi-turn tasks",
    },
  ]

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {/* ── Header bar ──────────────────────────────────────────────── */}
      <div className="flex items-center justify-between border-b border-border/40 bg-card/30 px-4 py-0">
        {/* Mode tabs */}
        <div className="flex items-center gap-1">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const isActive = mode === tab.id
            const badgeCount = tab.id === "agent" ? agentBadgeCount : 0
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleModeChange(tab.id)}
                className={`
                  relative flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium
                  transition-colors duration-200
                  ${
                    isActive
                      ? "text-foreground"
                      : "text-muted-foreground/60 hover:text-muted-foreground"
                  }
                `}
                title={tab.description}
              >
                <Icon className="size-4" />
                <span>{tab.label}</span>
                {badgeCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                    {badgeCount > 9 ? "9+" : badgeCount}
                  </span>
                )}
                {isActive && (
                  <motion.div
                    layoutId="mode-tab-indicator"
                    className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary"
                    transition={{ type: "spring", stiffness: 300, damping: 30 }}
                  />
                )}
              </button>
            )
          })}
        </div>

        <button
          onClick={() => setShowSettings(!showSettings)}
          className="flex items-center justify-center size-8 rounded-lg text-muted-foreground/50 hover:text-muted-foreground hover:bg-card/50 transition-colors"
          title="Settings"
        >
          <Palette className="size-4" />
        </button>
      </div>

      {/* ── Content ─────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-hidden">
        <AnimatePresence mode="wait">
          {mode === "agent" ? (
            <motion.div
              key="agent"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="h-full"
            >
              <AgentPage />
            </motion.div>
          ) : (
            <motion.div
              key="workspace"
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="h-full"
            >
              <ChatPage
                pendingSessionId={pendingSessionId}
                onSessionOpened={handleSessionOpened}
              />
            </motion.div>
          )}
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
