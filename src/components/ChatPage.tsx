import { useCallback, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { ArrowDownCircle, Bot, LogOut, Moon, Menu, PanelLeftClose, PanelRightClose, Plus, Search, Settings, Star, Sun, X, Pencil } from "lucide-react"
import { cn } from "@/lib/utils"
import SessionSidebar from "./SessionSidebar"
import MessageList from "./MessageList"
import MessageInput from "./MessageInput"
import SourcesPanel from "./SourcesPanel"
import SlashCommandMenu from "./SlashCommandMenu"
import { useAutoScroll } from "../hooks/useAutoScroll"
import type { ChatInteraction, ChatMessage, ConversationMessage, Session, StreamEvent } from "../api/client"
import {
  sendMessage,
  streamSession,
  sendCommand,
  fetchMessages,
  checkSession,
  fetchSessions,
  deleteSession as apiDeleteSession,
  performAction,
  logout,
  getStoredUser,
  fetchModelInfo,
  setModel,
  renameSession,
  togglePinSession,
  toggleArchiveSession,
  fetchMe,
  editSessionMessage,
  deleteSessionMessage,
  toggleSessionMessageBookmark,
  fetchSessionBookmarkedMessages,
  getLastTtftTiming,
} from "../api/client"
import type { ModelInfo, ModelProvider } from "../api/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import ArtifactRenderer from "./ArtifactRenderer"
import UserManagementDialog from "./UserManagementDialog"
import WatchdogPage from "./WatchdogPage"
import UsagePanel from "./UsagePanel"
import { Activity, BarChart3, Users } from "lucide-react"

// ── Command panel configurations ──────────────────────────────────────────

interface PanelConfigControl {
  label: string
  value: string
  variant?: "default" | "secondary" | "ghost" | "destructive"
}

interface PanelConfig {
  title: string
  content: string
  controls: PanelConfigControl[]
  secondary_controls?: PanelConfigControl[]
}

const PANEL_CONFIGS: Record<string, PanelConfig> = {
  "/reasoning": {
    title: "Reasoning configuration",
    content: "**Reasoning** controls how much the model thinks before responding.",
    controls: [
      { label: "None", value: "none", variant: "secondary" },
      { label: "Minimal", value: "minimal", variant: "secondary" },
      { label: "Low", value: "low", variant: "secondary" },
      { label: "Medium", value: "medium", variant: "default" },
      { label: "High", value: "high", variant: "secondary" },
      { label: "XHigh", value: "xhigh", variant: "secondary" },
    ],
    secondary_controls: [
      { label: "Show thinking", value: "show", variant: "ghost" },
      { label: "Hide thinking", value: "hide", variant: "ghost" },
    ],
  },
  "/personality": {
    title: "Personality presets",
    content: "Choose a personality for Hermes in this session.",
    controls: [
      { label: "Default", value: "default", variant: "default" },
      { label: "Professional", value: "professional", variant: "secondary" },
      { label: "Creative", value: "creative", variant: "secondary" },
      { label: "Humorous", value: "humorous", variant: "secondary" },
      { label: "Concise", value: "concise", variant: "secondary" },
      { label: "Empathetic", value: "empathetic", variant: "secondary" },
      { label: "Socratic", value: "socratic", variant: "secondary" },
      { label: "Pirate", value: "pirate", variant: "secondary" },
    ],
  },
  "/goal": {
    title: "Standing goal",
    content: "A **standing goal** is something Hermes works on across multiple turns.",
    controls: [
      { label: "Set goal", value: "set", variant: "default" },
      { label: "Show status", value: "status", variant: "secondary" },
      { label: "Pause", value: "pause", variant: "secondary" },
      { label: "Resume", value: "resume", variant: "secondary" },
      { label: "Clear", value: "clear", variant: "destructive" },
    ],
  },
  "/background": {
    title: "Background task",
    content: "Run a prompt in the background.",
    controls: [
      { label: "Run in background", value: "run", variant: "default" },
    ],
  },
  "/usage": {
    title: "Usage & token stats",
    content: "Session usage information.",
    controls: [
      { label: "Show usage", value: "show", variant: "default" },
      { label: "Show insights", value: "insights", variant: "secondary" },
    ],
  },
}

function generateMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function upsertInteraction(
  interactions: ChatInteraction[],
  next: ChatInteraction,
): ChatInteraction[] {
  const index = interactions.findIndex((interaction) => interaction.id === next.id)
  if (index === -1) return [...interactions, next]
  return interactions.map((interaction, i) => (i === index ? next : interaction))
}

export default function ChatPage({
  pendingSessionId = null,
  onSessionOpened,
  defaultSessionId = null,
  onToggleSettings,
}: {
  pendingSessionId?: string | null
  onSessionOpened?: () => void
  defaultSessionId?: string | null
  onToggleSettings?: () => void
}) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("webchat_theme") === "dark")

  // Model state
  const [currentModel, setCurrentModel] = useState("")
  const [currentProvider, setCurrentProvider] = useState("")
  const [currentProviderLabel, setCurrentProviderLabel] = useState("")
  const [providers, setProviders] = useState<ModelProvider[]>([])
  const [modelChanging, setModelChanging] = useState(false)
  const [modelLoading, setModelLoading] = useState(false)

  const [messagesBySession] = useState<Map<string, ChatMessage[]>>(
    () => new Map(),
  )
  const [, setRenderKey] = useState(0)

  const activeMessages = activeSessionId
    ? messagesBySession.get(activeSessionId) || []
    : []

  const streamingContentRef = useRef("")
  const streamingThinkingRef = useRef("")
  const streamingInteractionsRef = useRef<ChatInteraction[]>([])
  const streamingMessageIdRef = useRef("")
  const [streamingDisplay, setStreamingDisplay] = useState("")
  const [streamingThinking, setStreamingThinking] = useState("")
  const [streamingInteractions, setStreamingInteractions] = useState<ChatInteraction[]>([])
  const streamingToolCallsRef = useRef<ChatInteraction[]>([])
  const [streamingToolCalls, setStreamingToolCalls] = useState<ChatInteraction[]>([])

  // Cross-tab/device live-update polling
  const lastCheckedTsRef = useRef<number>(0)
  const sessionPollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Streaming blocks: chronologically ordered segments of reasoning text + tool calls
  const streamingBlocksRef = useRef<any[]>([])
  const [streamingBlocks, setStreamingBlocks] = useState<any[]>([])
  const [isStreaming, setIsStreaming] = useState(false)
  const isStreamingRef = useRef(false)
  const resumingStreamsRef = useRef<Set<string>>(new Set())
  const sendT0Ref = useRef(0)
  // Keep the ref in sync with the React state for re-render-triggering checks
  const updateStreamingState = useCallback((val: boolean) => {
    isStreamingRef.current = val
    setIsStreaming(val)
  }, [])
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const [sidebarArtifact, setSidebarArtifact] = useState<{ code: string; language: string } | null>(null)
  const [usersOpen, setUsersOpen] = useState(false)

  const [user, setUser] = useState(getStoredUser)
  const isAdmin = user?.role === "admin"
  const [showWatchdog, setShowWatchdog] = useState(false)
  const [showUsagePanel, setShowUsagePanel] = useState(false)
  const [usagePanelDefaultTab, setUsagePanelDefaultTab] = useState<string>("overview")

  // ── Features ported from Chat mode ──────────────────────────────────────
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<{ id: string; role: string; content: string; timestamp: string }[]>([])
  const [searching, setSearching] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState("")
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  const [showSlashMenu, setShowSlashMenu] = useState(false)
  const [slashSearch, setSlashSearch] = useState("")
  const inputContainerRef = useRef<HTMLDivElement>(null)

  // Refresh identity/role from the server so the admin tools appear even for
  // sessions whose stored user object predates the role field.
  useEffect(() => {
    fetchMe()
      .then((me) => {
        setUser(me)
        try {
          localStorage.setItem("webchat_user", JSON.stringify(me))
        } catch {
          // ignore storage failures
        }
      })
      .catch(() => {
        // not fatal — fall back to the stored user
      })
  }, [])

  // Single auto-scroll hook — manages the scroll container ref, sticky tracking,
  // banner state, onContent() for streaming follow, scrollToBottom() for hard
  // jumps on send, and jumpDown() for the banner's smooth glide.
  const { scrollRef: scrollContainerRef, showBanner, onContent, clearBanner, jumpDown, scrollToBottom } = useAutoScroll()

  const forceUpdate = useCallback(() => {
    setRenderKey((k) => k + 1)
  }, [])

  const resetStreamingBuffers = useCallback(() => {
    streamingContentRef.current = ""
    streamingThinkingRef.current = ""
    streamingInteractionsRef.current = []
    streamingToolCallsRef.current = []
    streamingBlocksRef.current = []
    streamingMessageIdRef.current = ""
    setStreamingDisplay("")
    setStreamingThinking("")
    setStreamingInteractions([])
    setStreamingToolCalls([])
    setStreamingBlocks([])
  }, [])

  useEffect(() => {
    // Load sessions immediately — don't block on model info
    loadSessions()
  }, [])

  // When a session is opened from Chat export, select it
  useEffect(() => {
    if (pendingSessionId) {
      setActiveSessionId(pendingSessionId)
      loadMessages(pendingSessionId)
      // Update URL hash
      window.history.replaceState(
        null,
        "",
        `#session=${pendingSessionId.slice(0, 12)}`,
      )
      onSessionOpened?.()
    }
  }, [pendingSessionId])

  // Auto-select default session when sessions have loaded
  useEffect(() => {
    if (defaultSessionId && sessions.length > 0 && !activeSessionId) {
      const found = sessions.find((s) => s.session_id === defaultSessionId)
      if (found && !pendingSessionId) {
        setActiveSessionId(found.session_id)
        loadMessages(found.session_id)
        window.history.replaceState(
          null,
          "",
          `#session=${defaultSessionId.slice(0, 12)}`,
        )
      }
    }
  }, [defaultSessionId, sessions, activeSessionId, pendingSessionId])

  // Poll for session title updates (Hermes renames sessions after AI generates a title)
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const updated = await fetchSessions()
        setSessions(updated)
      } catch {
        // silently ignore poll errors
      }
    }, 30_000)
    return () => clearInterval(interval)
  }, [])

  // On mount, check URL hash for a conversation fragment and navigate to it.
  // Also listen for hashchange events (e.g. from push notification taps).
  useEffect(() => {
    function handleHash() {
      const hash = window.location.hash.slice(1) // remove '#'
      if (!hash) return
      const sessionMatch = hash.match(/^session=(.+)$/)
      if (sessionMatch) {
        const frag = sessionMatch[1]
        // Try to find a matching session by the fragment prefix
        fetchSessions().then((sessions) => {
          const found = sessions.find((s) => s.session_id.startsWith(frag))
          if (found) {
            setSessions(sessions)
            handleSelectSession(found.session_id)
          }
        })
      }
    }

    handleHash()
    window.addEventListener("hashchange", handleHash)
    return () => window.removeEventListener("hashchange", handleHash)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode)
    localStorage.setItem("webchat_theme", darkMode ? "dark" : "light")
  }, [darkMode])

  const loadSessions = async () => {
    try {
      const s = await fetchSessions()
      setSessions(s)
    } catch (err) {
      console.error("Failed to load sessions:", err)
    }
  }

  const loadMessages = async (sessionId: string) => {
    try {
      const messages = await fetchMessages(sessionId)
      messagesBySession.set(sessionId, messages)
      forceUpdate()
      requestAnimationFrame(() => onContent())
      void resumeLiveStream(sessionId)
    } catch (err) {
      console.error("[SCROLL] Failed to load messages:", err)
      setError("Failed to load conversation messages")
    }
  }

  const loadModelInfo = async (sessionId?: string) => {
    try {
      setModelLoading(true)
      const info = await fetchModelInfo(sessionId)
      setCurrentModel(info.current_model)
      setCurrentProvider(info.current_provider)
      setCurrentProviderLabel(info.current_provider_label)
      setProviders(info.providers)
    } catch (err) {
      console.error("[ModelSelector] Failed to load model info:", err)
    } finally {
      setModelLoading(false)
    }
  }

  useEffect(() => {
    // Load model info in a separate effect so it doesn't delay chat rendering
    loadModelInfo()
  }, [])

  // ── Cross-tab/device session poll ──────────────────────────────────────
  // While a session is open and not actively streaming, poll the backend
  // every 3 seconds for new messages (cron job outputs, replies from other
  // tabs, push action replies, etc.).
  useEffect(() => {
    // Clean up previous poll interval
    if (sessionPollRef.current) {
      clearInterval(sessionPollRef.current)
      sessionPollRef.current = null
    }
    if (!activeSessionId) return

    const sessionId = activeSessionId
    lastCheckedTsRef.current = Date.now() / 1000

    sessionPollRef.current = setInterval(async () => {
      if (isStreamingRef.current) return  // SSE handles real-time for active streams
      const since = lastCheckedTsRef.current
      try {
        const result = await checkSession(sessionId, since)
        if (result.has_new && result.last_timestamp) {
          lastCheckedTsRef.current = result.last_timestamp
          await loadMessages(sessionId)
        } else if (result.last_timestamp) {
          lastCheckedTsRef.current = result.last_timestamp
        }
      } catch {
        // Silently retry next tick — transient network blips are expected
      }
    }, 3000)

    return () => {
      if (sessionPollRef.current) {
        clearInterval(sessionPollRef.current)
        sessionPollRef.current = null
      }
    }
  }, [activeSessionId])

  const handleSelectSession = (sessionId: string) => {
    if (isStreamingRef.current) return
    setActiveSessionId(sessionId)
    setError(null)
    if (!messagesBySession.has(sessionId)) {
      loadMessages(sessionId)
    } else {
      requestAnimationFrame(() => onContent())
    }
    // Update URL hash with session ID fragment
    window.history.replaceState(null, "", `#session=${sessionId.slice(0, 12)}`)
  }

  const handleNewSession = () => {
    if (isStreamingRef.current) return
    setActiveSessionId(null)
    setInput("")
    setError(null)
    // Clear URL hash
    window.history.replaceState(null, "", window.location.pathname)
  }

  const handleDeleteSession = async (sessionId: string) => {
    try {
      await apiDeleteSession(sessionId)
      messagesBySession.delete(sessionId)
      if (activeSessionId === sessionId) {
        setActiveSessionId(null)
      }
      await loadSessions()
      forceUpdate()
    } catch (err) {
      console.error("Failed to delete session:", err)
    }
  }

  const handleRenameSession = useCallback(async (sessionId: string, title: string) => {
    try {
      await renameSession(sessionId, title)
      await loadSessions()
    } catch (err) {
      console.error("Failed to rename session:", err)
    }
  }, [])

  const handleTogglePin = useCallback(async (sessionId: string) => {
    try {
      await togglePinSession(sessionId)
      await loadSessions()
    } catch (err) {
      console.error("Failed to toggle pin:", err)
    }
  }, [])

  const handleToggleArchive = useCallback(async (sessionId: string) => {
    try {
      await toggleArchiveSession(sessionId)
      await loadSessions()
    } catch (err) {
      console.error("Failed to toggle archive:", err)
    }
  }, [])

  const handleStreamEvent = (event: StreamEvent) => {
    const content = event.content || ""
    const evtT0 = performance.now()
    if (event.type === "typing") {
      console.log(`[TTFT-stream] typing event received at t=${(evtT0 - sendT0Ref.current).toFixed(0)}ms`)
    }
    if (event.type === "status") {
      console.log(`[TTFT-stream] status="${event.status}" event received at t=${(evtT0 - sendT0Ref.current).toFixed(0)}ms`)
    }
    // Issue 3 debug: track done event
    if (event.type === "done") {
      console.log("[FINALIZE] done event received, session:", event.session_id, "msgId:", event.message_id)
    }
    // Set message_id from the first event that has one, then never
    // change it. Stable ID means the streaming placeholder and finalized
    // message share the same React key, preventing a remount flicker.
    if (event.message_id && !streamingMessageIdRef.current) {
      streamingMessageIdRef.current = event.message_id
    }

    switch (event.type) {
      case "response":
        streamingContentRef.current += content
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "replace":
        streamingContentRef.current = content
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "thinking":
      case "reasoning":
        streamingThinkingRef.current += content
        setStreamingThinking(streamingThinkingRef.current)
        // Append reasoning text to the last text block, or create one
        {
          const blocks = streamingBlocksRef.current
          if (blocks.length > 0 && blocks[blocks.length - 1].type === "text") {
            blocks[blocks.length - 1].content += content
          } else {
            blocks.push({ type: "text", content })
          }
          setStreamingBlocks([...blocks])
        }
        onContent()
        break
      case "interaction":
        if (event.interaction) {
          const updated = upsertInteraction(streamingInteractionsRef.current, event.interaction)
          streamingInteractionsRef.current = updated
          setStreamingInteractions([...updated])
          if (event.interaction.kind === "tool_call") {
            streamingToolCallsRef.current = upsertInteraction(streamingToolCallsRef.current, event.interaction)
            setStreamingToolCalls([...streamingToolCallsRef.current])
          }
          // Insert tool call as a block in chronological order
          if (event.interaction.kind === "tool_call") {
            streamingBlocksRef.current.push({ type: "tool_call", interaction: event.interaction })
            setStreamingBlocks([...streamingBlocksRef.current])
            onContent()
          }
        }
        break
      case "status":
        if (event.status === "processing" && !streamingThinkingRef.current) {
          setStreamingThinking(content || "Hermes is processing...")
        }
        break
      case "typing":
        if (!streamingThinkingRef.current) {
          setStreamingThinking("Waiting for Hermes to start responding...")
        }
        break
      case "media":
        // Structured media event from adapter — append as MEDIA: marker
        // so the frontend's parseMediaMarkers() picks it up naturally.
        // The file path is served via /api/media.
        {
          const path = (event as any).path || ""
          if (path) {
            streamingContentRef.current += `\nMEDIA:${path}`
            setStreamingDisplay(streamingContentRef.current)
            onContent()
          }
        }
        break
      case "error":
        if (content) setError(content)
        break
      case "done":
        clearBanner()
        break
    }
  }

  async function resumeLiveStream(sessionId: string) {
    if (isStreamingRef.current || resumingStreamsRef.current.has(sessionId)) return

    resumingStreamsRef.current.add(sessionId)
    resetStreamingBuffers()
    setLoading(true)
    updateStreamingState(true)

    try {
      const attached = await streamSession(sessionId, handleStreamEvent)
      if (!attached) return

      const finalContent = streamingContentRef.current
      const finalThinking = streamingThinkingRef.current
      const finalInteractions = streamingInteractionsRef.current
      const finalBlocks = streamingBlocksRef.current

      if (finalContent || finalThinking || finalInteractions.length > 0) {
        const sessionMessages = messagesBySession.get(sessionId) || []
        const assistantId = streamingMessageIdRef.current || generateMessageId()
        const alreadyPresent = sessionMessages.some((message) => message.id === assistantId)
        if (!alreadyPresent) {
          messagesBySession.set(sessionId, [
            ...sessionMessages,
            {
              role: "assistant",
              content: finalContent,
              thinking: finalThinking,
              interactions: finalInteractions,
              blocks: finalBlocks,
              id: assistantId,
              timestamp: new Date().toISOString(),
            },
          ])
          updateStreamingState(false)
          forceUpdate()
        }
      }

      await loadSessions()
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to resume live response"
      setError(errorMsg)
    } finally {
      resumingStreamsRef.current.delete(sessionId)
      resetStreamingBuffers()
      setLoading(false)
      updateStreamingState(false)
      clearBanner()
    }
  }

  const handleSend = useCallback(async (files: File[] = []) => {
    const text = input.trim()
    if ((!text && files.length === 0) || (loading && !isStreamingRef.current)) return

    const sendT0 = performance.now()
    sendT0Ref.current = sendT0
    console.log(`[TTFT-handleSend t0] handleSend invoked`)

    // If the agent is currently streaming, send as a /steer command
    if (isStreamingRef.current) {
      if (!text) return

      const currentSessionId = activeSessionId
      if (!currentSessionId) return

      const steerText = `/steer ${text}`
      setInput("")

      // Add the user message to the UI immediately
      const steerMessage: ChatMessage = {
        role: "user",
        content: text,
        id: generateMessageId(),
        timestamp: new Date().toISOString(),
      }
      const existingMessages = messagesBySession.get(currentSessionId) || []
      messagesBySession.set(currentSessionId, [...existingMessages, steerMessage])
      forceUpdate()

      scrollToBottom()

      // Fire-and-forget — no new SSE stream, the existing stream continues
      await sendCommand(steerText, currentSessionId).catch((err) => {
        console.error("[STEER] sendCommand error:", err)
        setError(err instanceof Error ? err.message : "Steer failed")
      })
      return
    }

    // ── Command panel detection ──
    const lowerText = text.toLowerCase().trim()
    const panelConfig = PANEL_CONFIGS[lowerText]
    if (panelConfig) {
      setInput("")

      let currentSessionId = activeSessionId
      if (!currentSessionId) {
        currentSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        setActiveSessionId(currentSessionId)
        messagesBySession.set(currentSessionId, [])
        window.history.replaceState(null, "", `#session=${currentSessionId.slice(0, 12)}`)
      }

      const allControls = [
        ...panelConfig.controls.map((c) => ({
          ...c,
          value: `${lowerText} ${c.value}`,
        })),
        ...(panelConfig.secondary_controls || []).map((c) => ({
          ...c,
          value: `${lowerText} ${c.value}`,
        })),
      ]

      const panelInteraction: ChatInteraction = {
        id: `panel-${Date.now()}`,
        kind: "command_panel",
        title: panelConfig.title,
        content: panelConfig.content,
        controls: allControls,
        disabled: false,
      }

      const sessionMessages = messagesBySession.get(currentSessionId) || []
      messagesBySession.set(currentSessionId, [
        ...sessionMessages,
        {
          role: "assistant",
          content: "",
          interactions: [panelInteraction],
          id: generateMessageId(),
          timestamp: new Date().toISOString(),
        },
      ])
      forceUpdate()
      scrollToBottom()
      return
    }

    setLoading(true)
    setError(null)
    updateStreamingState(true)

    streamingContentRef.current = ""
    streamingThinkingRef.current = ""
    streamingInteractionsRef.current = []
    streamingToolCallsRef.current = []
    streamingBlocksRef.current = []
    streamingMessageIdRef.current = ""
    setStreamingDisplay("")
    setStreamingThinking("")
    setStreamingInteractions([])
    setStreamingToolCalls([])
    setStreamingBlocks([])

    const userMessage: ChatMessage = {
      role: "user",
      content: text,
      attachments: files.map((file) => ({
        name: file.name,
        type: file.type || "application/octet-stream",
        size: file.size,
        url: URL.createObjectURL(file),
      })),
      id: generateMessageId(),
      timestamp: new Date().toISOString(),
    }

    let currentSessionId = activeSessionId

    if (!currentSessionId) {
      currentSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      setActiveSessionId(currentSessionId)
      messagesBySession.set(currentSessionId, [])
      // Update URL immediately so the conversation is navigable before the response starts
      window.history.replaceState(null, "", `#session=${currentSessionId.slice(0, 12)}`)
    }

    const existingMessages = messagesBySession.get(currentSessionId) || []
    messagesBySession.set(currentSessionId, [...existingMessages, userMessage])
    forceUpdate()
    setInput("")

    // Always scroll to bottom when user sends — don't rely on sticky state
    scrollToBottom()

    console.log(`[TTFT-handleSend] pre-send UI update took ${(performance.now() - sendT0).toFixed(0)}ms, now calling sendMessage()`)

    try {
      const t_await_msg = performance.now()
      const returnedSessionId = await sendMessage(
        text,
        currentSessionId,
        handleStreamEvent,
        files,
      )
      const t_post_stream = performance.now()
      console.log(`[TTFT-handleSend] sendMessage() returned in ${(t_post_stream - sendT0).toFixed(0)}ms`)

      const finalSessionId = returnedSessionId || currentSessionId || ""

      const finalContent = streamingContentRef.current
      const finalThinking = streamingThinkingRef.current

      if (finalContent || finalThinking || streamingInteractionsRef.current.length > 0) {
        const sessionMessages = messagesBySession.get(finalSessionId) || []
        const ttftTiming = getLastTtftTiming()
        const assistantMessage: ChatMessage = {
          role: "assistant",
          content: finalContent,
          thinking: finalThinking,
          interactions: streamingInteractionsRef.current,
          blocks: streamingBlocksRef.current,
          id: streamingMessageIdRef.current || generateMessageId(),
          timestamp: new Date().toISOString(),
          token_usage: ttftTiming ? {
            total: 0,
            input: 0,
            output: 0,
            duration_ms: ttftTiming.total_duration_ms,
          } : undefined,
        }
        messagesBySession.set(finalSessionId, [
          ...sessionMessages,
          assistantMessage,
        ])

        // CRITICAL: Clear streaming state BEFORE forceUpdate. If we don't,
        // the streaming placeholder (id: "streaming") is still appended to
        // allDisplayMessages because isStreamingRef is still true, creating
        // a duplicate assistant message.
        updateStreamingState(false)
        setLoading(false)
        setStreamingDisplay("")
        setStreamingThinking("")
        streamingContentRef.current = ""
        streamingThinkingRef.current = ""
        streamingInteractionsRef.current = []
        streamingMessageIdRef.current = ""
        setStreamingInteractions([])

        forceUpdate()
      } else {
        updateStreamingState(false)
        setLoading(false)
        setStreamingDisplay("")
        setStreamingThinking("")
        streamingContentRef.current = ""
        streamingThinkingRef.current = ""
        streamingInteractionsRef.current = []
        streamingMessageIdRef.current = ""
        setStreamingInteractions([])
      }

      if (finalSessionId && finalSessionId !== currentSessionId) {
        setActiveSessionId(finalSessionId)
      }

      const t_loadSessions = performance.now()
      await loadSessions()
      console.log(`[TTFT-handleSend] loadSessions() took ${(performance.now() - t_loadSessions).toFixed(0)}ms`)

      // Update URL hash with the session ID fragment
      const t_fetchSessions = performance.now()
      const updatedSessions = await fetchSessions()
      console.log(`[TTFT-handleSend] fetchSessions() took ${(performance.now() - t_fetchSessions).toFixed(0)}ms`)
      setSessions(updatedSessions)
      const sid = finalSessionId || currentSessionId
      if (sid) {
        window.history.replaceState(null, "", `#session=${sid.slice(0, 12)}`)
      }
    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to send message"
      setError(errorMsg)
    } finally {
      setLoading(false)
      updateStreamingState(false)
    }
  }, [input, loading, activeSessionId, forceUpdate, resetStreamingBuffers])

  const handleStop = useCallback(async () => {
    const sessionId = activeSessionId
    if (!sessionId || !isStreamingRef.current) {
      return
    }
    await sendCommand("/stop", sessionId).catch((err) => {
      console.error("[STOP] sendCommand error:", err)
      setError(err instanceof Error ? err.message : "Stop failed")
    })
  }, [activeSessionId])

  // ── Features ported from Chat mode: edit, delete, search, slash, shortcuts ──
  const [bookmarkedMessages, setBookmarkedMessages] = useState<ConversationMessage[]>([])
  const [showBookmarks, setShowBookmarks] = useState(false)

  const handleEditMessage = useCallback((messageId: string) => {
    const msg = activeMessages.find((m) => m.id === messageId)
    if (!msg) return
    setEditingMessageId(messageId)
    setEditingContent(msg.content)
    requestAnimationFrame(() => editInputRef.current?.focus())
  }, [activeMessages])

  const handleSaveEdit = useCallback(async () => {
    if (!activeSessionId || !editingMessageId) return
    try {
      await editSessionMessage(activeSessionId, editingMessageId, editingContent)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.map((m) => (m.id === editingMessageId ? { ...m, content: editingContent } : m)),
      )
      setEditingMessageId(null)
      setEditingContent("")
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to edit message:", err)
    }
  }, [activeSessionId, editingMessageId, editingContent, messagesBySession, forceUpdate])

  const handleCancelEdit = useCallback(() => {
    setEditingMessageId(null)
    setEditingContent("")
  }, [])

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    if (!activeSessionId) return
    if (!confirm("Delete this message?")) return
    try {
      await deleteSessionMessage(activeSessionId, messageId)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.filter((m) => m.id !== messageId),
      )
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to delete message:", err)
    }
  }, [activeSessionId, messagesBySession, forceUpdate])

  const handleBookmarkMessage = useCallback(async (messageId: string) => {
    if (!activeSessionId) return
    try {
      const bookmarked = await toggleSessionMessageBookmark(activeSessionId, messageId)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.map((m) => (m.id === messageId ? { ...m, bookmarked } : m)),
      )
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to toggle bookmark:", err)
    }
  }, [activeSessionId, messagesBySession, forceUpdate])

  const handleSearchMessages = useCallback(async () => {
    if (!activeSessionId || !searchQuery.trim()) return
    setSearching(true)
    try {
      const msgs = messagesBySession.get(activeSessionId) || []
      const q = searchQuery.trim().toLowerCase()
      const results = msgs
        .filter((m) => m.content.toLowerCase().includes(q))
        .map((m) => ({ id: m.id, role: m.role, content: m.content.slice(0, 200), timestamp: m.timestamp }))
      setSearchResults(results)
    } catch {
      // ignore
    } finally {
      setSearching(false)
    }
  }, [activeSessionId, searchQuery, messagesBySession])

  const toggleSearch = useCallback(() => {
    setShowSearch((v) => !v)
    setSearchQuery("")
    setSearchResults([])
    setShowBookmarks(false)
  }, [])

  const toggleBookmarks = useCallback(async () => {
    if (showBookmarks) {
      setShowBookmarks(false)
      return
    }
    setShowBookmarks(true)
    setShowSearch(false)
    try {
      const all = await fetchSessionBookmarkedMessages()
      setBookmarkedMessages(all)
    } catch (err) {
      console.error("[Workspace] Failed to fetch bookmarks:", err)
    }
  }, [showBookmarks])

  const handleSlashInput = useCallback((value: string) => {
    setInput(value)
    if (value.startsWith("/")) {
      const cmd = value.slice(1).split(" ")[0]
      setShowSlashMenu(true)
      setSlashSearch(cmd)
    } else if (showSlashMenu) {
      setShowSlashMenu(false)
      setSlashSearch("")
    }
  }, [showSlashMenu])

  const handleSlashSelect = useCallback((command: string) => {
    setInput(command + " ")
    setShowSlashMenu(false)
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".message-input textarea")
      ta?.focus()
    })
  }, [])

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      const isInput = tag === "INPUT" || tag === "TEXTAREA"

      if (e.key === "Escape") {
        if (showSearch) { setShowSearch(false); e.preventDefault() }
        else if (showBookmarks) { setShowBookmarks(false); e.preventDefault() }
        else if (editingMessageId) { handleCancelEdit(); e.preventDefault() }
        else if (showSlashMenu) { setShowSlashMenu(false); e.preventDefault() }
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "F") {
        e.preventDefault(); toggleSearch()
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "B") {
        e.preventDefault(); toggleBookmarks()
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "E") {
        e.preventDefault()
        // Workspace has no export-to-workspace, but keep the shortcut for consistency
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "n" && !isInput) {
        e.preventDefault(); handleNewSession()
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp" && !isInput) {
        e.preventDefault()
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" })
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown" && !isInput) {
        e.preventDefault()
        const el = scrollContainerRef.current
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
      }
      if (e.key === "/" && !isInput) {
        e.preventDefault(); toggleSearch()
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [showSearch, showSlashMenu, showBookmarks, editingMessageId, toggleSearch, toggleBookmarks, handleCancelEdit])

  const updateInteractionEverywhere = useCallback((interaction: ChatInteraction) => {
    if (!activeSessionId) return
    streamingInteractionsRef.current = upsertInteraction(
      streamingInteractionsRef.current,
      interaction,
    )
    setStreamingInteractions([...streamingInteractionsRef.current])
    const currentMessages = messagesBySession.get(activeSessionId) || []
    messagesBySession.set(
      activeSessionId,
      currentMessages.map((message) => ({
        ...message,
        interactions: message.interactions?.some((item) => item.id === interaction.id)
          ? upsertInteraction(message.interactions, interaction)
          : message.interactions,
      })),
    )
    forceUpdate()
  }, [activeSessionId, forceUpdate, messagesBySession])

  const handleAction = useCallback(async (interactionId: string, value: string) => {
    // ── Frontend-generated panel actions ──
    if (interactionId.startsWith("panel-")) {
      const command = value
      if (!command || !activeSessionId) return

      // Intercept /usage commands — show UsagePanel instead of sending to gateway
      if (command.startsWith("/usage ")) {
        const subCmd = command.split(" ")[1]
        setUsagePanelDefaultTab(subCmd === "insights" ? "history" : "overview")
        setShowUsagePanel(true)

        // Disable the panel interaction
        updateInteractionEverywhere({
          id: interactionId,
          kind: "command_panel",
          title: "",
          content: "",
          controls: [],
          disabled: true,
          selected: command,
        } as ChatInteraction)
        return
      }

      setLoading(true)
      updateStreamingState(true)
      resetStreamingBuffers()

      // Add user message
      const userMsg: ChatMessage = {
        role: "user",
        content: command,
        id: generateMessageId(),
        timestamp: new Date().toISOString(),
      }
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(activeSessionId, [...msgs, userMsg])
      forceUpdate()
      scrollToBottom()

      try {
        await sendMessage(command, activeSessionId, handleStreamEvent)
      } catch (err: any) {
        const errMsg = err instanceof Error ? err.message : "Command failed"
        setError(errMsg)
        updateStreamingState(false)
        setLoading(false)
        return
      }

      // Finalize assistant message from streaming buffers
      const finalContent = streamingContentRef.current
      if (finalContent || streamingThinkingRef.current || streamingInteractionsRef.current.length > 0) {
        const sessionMessages = messagesBySession.get(activeSessionId) || []
        const assistantMsg: ChatMessage = {
          role: "assistant",
          content: finalContent,
          thinking: streamingThinkingRef.current,
          interactions: streamingInteractionsRef.current,
          blocks: streamingBlocksRef.current,
          id: streamingMessageIdRef.current || generateMessageId(),
          timestamp: new Date().toISOString(),
          token_usage: getLastTtftTiming() ? {
            total: 0, input: 0, output: 0,
            duration_ms: getLastTtftTiming()!.total_duration_ms,
          } : undefined,
        }
        messagesBySession.set(activeSessionId, [...sessionMessages, assistantMsg])
      }

      updateStreamingState(false)
      setLoading(false)
      resetStreamingBuffers()
      await loadSessions()

      // Disable the panel interaction
      updateInteractionEverywhere({
        id: interactionId,
        kind: "command_panel",
        title: "",
        content: "",
        controls: [],
        disabled: true,
        selected: command,
      } as ChatInteraction)

      return
    }

    try {
      const result = await performAction(interactionId, value)
      if (result.interaction) {
        updateInteractionEverywhere(result.interaction)
      }
      if (result.message && activeSessionId) {
        const message: ChatMessage = typeof result.message === "string"
          ? {
              id: generateMessageId(),
              role: "assistant",
              content: result.message,
              timestamp: new Date().toISOString(),
            }
          : result.message
        const messages = messagesBySession.get(activeSessionId) || []
        messagesBySession.set(activeSessionId, [...messages, message])
        forceUpdate()
        await loadSessions()

        // Refresh model badge after model picker changes model
        if (result.interaction?.kind === "model_select" && result.interaction.disabled) {
          loadModelInfo(activeSessionId)
        }
      }
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to perform action"
      setError(errorMsg)
    }
  }, [activeSessionId, forceUpdate, updateInteractionEverywhere, loadModelInfo, loadSessions, resetStreamingBuffers])

  const handleArtifactSidebar = useCallback((code: string, language: string) => {
    setSidebarArtifact((prev) =>
      prev?.code === code && prev?.language === language ? null : { code, language }
    )
  }, [])

  const handleLogout = () => {
    logout()
    window.location.reload()
  }

  const handleModelChange = useCallback(async (provider: string, model: string) => {
    setModelChanging(true)
    try {
      const result = await setModel(provider, model, activeSessionId || undefined)

      // Update model state from POST response
      setCurrentModel(result.model)
      setCurrentProvider(result.provider)
      setCurrentProviderLabel(result.provider_label)

      // Refresh provider list — GET /api/model now respects session overrides
      if (activeSessionId) {
        await loadModelInfo(activeSessionId)
      }
    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to switch model"
      console.error("[ModelSelector] Switch failed:", errorMsg)
      setError(errorMsg)
    } finally {
      setModelChanging(false)
    }
  }, [activeSessionId])

  const allDisplayMessages = [...activeMessages]
  if (isStreamingRef.current || loading) {
    allDisplayMessages.push({
      role: "assistant" as const,
      content: streamingDisplay,
      thinking: streamingThinking,
      streaming: true,
      interactions: streamingInteractions,
      blocks: streamingBlocks,
      id: streamingMessageIdRef.current || "streaming",
      timestamp: new Date().toISOString(),
    })
  }

  return (
    <div className="flex h-full bg-background text-foreground">
      {showWatchdog ? (
        <WatchdogPage onClose={() => setShowWatchdog(false)} />
      ) : (
        <>
      {/* Mobile drawer backdrop */}
      {sidebarOpen && (
        <div
          className="sidebar-backdrop md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Desktop sidebar — inline */}
      <div className="hidden md:block">
        <SessionSidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelect={handleSelectSession}
          onNew={handleNewSession}
          onDelete={handleDeleteSession}
          onRename={handleRenameSession}
          onTogglePin={handleTogglePin}
          onToggleArchive={handleToggleArchive}
          open={sidebarOpen}
        />
      </div>

      {/* Mobile sidebar — overlay drawer */}
      <div
        className={cn(
          "sidebar-drawer-mobile md:hidden",
          sidebarOpen ? "block" : "hidden",
        )}
      >
        <SessionSidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelect={(id) => { handleSelectSession(id); setSidebarOpen(false) }}
          onNew={() => { handleNewSession(); setSidebarOpen(false) }}
          onDelete={handleDeleteSession}
          onRename={handleRenameSession}
          onTogglePin={handleTogglePin}
          onToggleArchive={handleToggleArchive}
          open={true}
        />
      </div>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="chat-header glass z-20 flex items-center justify-between rounded-none border-x-0 border-t-0 border-b border-border/40 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title="Toggle sidebar"
            >
              {sidebarOpen ? <PanelLeftClose className="size-4" /> : <Menu className="size-4" />}
            </Button>
            <Button variant="outline" size="sm" onClick={handleNewSession}>
              <Plus className="size-3.5" />
              <span className="new-chat-label">New chat</span>
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {activeSessionId && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleSearch}
                  title="Search messages (Ctrl+Shift+F)"
                  className={cn(showSearch && "text-primary")}
                >
                  <Search className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleBookmarks}
                  title="Bookmarked messages"
                  className={cn(showBookmarks && "text-yellow-500")}
                >
                  <Star className="size-3.5" />
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowUsagePanel(true)}
              title="Usage statistics"
              className={cn(showUsagePanel && "text-primary")}
            >
              <BarChart3 className="size-4" />
            </Button>
            {modelLoading ? (
              <div className="h-6 w-24 animate-pulse rounded-full bg-muted/50" />
            ) : (
              <Badge variant="outline" className="desktop-badge hidden border-border/70 bg-card text-xs text-muted-foreground sm:inline-flex">
                {activeSessionId ? "Web Chat" : "No conversation"}
              </Badge>
            )}
            {isAdmin && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setUsersOpen(true)}
                title="Manage users"
              >
                <Users className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowWatchdog(true)}
              title="Watchdog status"
            >
              <Activity className="size-4" />
            </Button>
            {onToggleSettings && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggleSettings}
                title="Settings"
              >
                <Settings className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setDarkMode((value) => !value)}
              title="Toggle theme"
            >
              {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            {user && (
              <span className="header-user-info">
                <Button variant="ghost" size="sm" onClick={handleLogout} title="Sign out">
                  <LogOut className="size-3.5" />
                  {user.username}
                </Button>
              </span>
            )}
          </div>
        </header>

        {/* ── Search Panel ──────────────────────────────────────────────── */}
        <AnimatePresence>
          {showSearch && activeSessionId && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden border-b border-border/20"
            >
              <div className="mx-auto max-w-3xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <Search className="size-4 text-muted-foreground shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleSearchMessages() }}
                    placeholder="Search messages..."
                    className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/50"
                  />
                  {searchQuery && (
                    <button type="button" onClick={() => { setSearchQuery(""); setSearchResults([]) }} className="text-muted-foreground hover:text-foreground">
                      <X className="size-3.5" />
                    </button>
                  )}
                  <Button variant="secondary" size="xs" onClick={handleSearchMessages} disabled={searching || !searchQuery.trim()}>
                    {searching ? "Searching..." : "Search"}
                  </Button>
                  <Button variant="ghost" size="icon-xs" onClick={toggleSearch}>
                    <X className="size-3.5" />
                  </Button>
                </div>
                {searchResults.length > 0 && (
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto">
                    {searchResults.map((r) => (
                      <div key={r.id} className="flex items-start gap-2 rounded-lg bg-card/50 px-3 py-2 text-xs">
                        <Badge variant="outline" className="shrink-0 text-[9px] uppercase">{r.role}</Badge>
                        <span className="line-clamp-2 text-muted-foreground">{r.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Bookmarks View ──────────────────────────────────────────── */}
        <AnimatePresence>
          {showBookmarks && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden border-b border-border/20"
            >
              <div className="mx-auto max-w-3xl px-4 py-3">
                <div className="mb-2 flex items-center gap-2">
                  <Star className="size-4 fill-yellow-500 text-yellow-500" />
                  <span className="text-xs font-medium">Bookmarked Messages</span>
                  <Button variant="ghost" size="icon-xs" onClick={toggleBookmarks}>
                    <X className="size-3.5" />
                  </Button>
                </div>
                {bookmarkedMessages.length === 0 ? (
                  <p className="text-xs text-muted-foreground/50">No bookmarked messages yet.</p>
                ) : (
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {bookmarkedMessages.map((bm) => (
                      <div key={bm.id} className="flex items-start gap-2 rounded-lg bg-card/50 px-3 py-2 text-xs">
                        <Star className="size-3 shrink-0 fill-yellow-500/50 text-yellow-500/50 mt-0.5" />
                        <Badge variant="outline" className="shrink-0 text-[9px] uppercase">{bm.role}</Badge>
                        <span className="line-clamp-2 text-muted-foreground">{bm.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main ref={scrollContainerRef} className="scroll-container chat-messages flex-1 overflow-y-auto pb-36">
          <div className="mx-auto w-full max-w-3xl">
            {!activeSessionId && !loading && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: "easeOut" }}
                className="flex flex-col items-center justify-center px-6 py-32 text-center"
              >
                <motion.div
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.1, type: "spring", stiffness: 200 }}
                  className="mb-5 flex size-16 items-center justify-center rounded-3xl border border-border/60 bg-card shadow-sm"
                >
                  <Bot className="size-7 text-primary" />
                </motion.div>
                <h1 className="text-2xl font-semibold tracking-tight">Hermes Web Chat</h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground/80">
                  Ask your agent anything. Markdown, math, code blocks, streaming replies,
                  and sandboxed interactive artifacts are rendered inline.
                </p>
              </motion.div>
            )}

            {activeSessionId && (
              <>
                <MessageList
                  messages={allDisplayMessages}
                  sessionId={activeSessionId || undefined}
                  onAction={handleAction}
                  onArtifactSidebar={handleArtifactSidebar}
                  onEdit={handleEditMessage}
                  onDelete={handleDeleteMessage}
                  onBookmark={handleBookmarkMessage}
                />
                {/* ── Sources panel (latest assistant message) ── */}
                {!isStreaming && activeMessages.length > 0 && (() => {
                  const lastAssistant = [...activeMessages].reverse().find(m => m.role === "assistant")
                  if (lastAssistant?.sources && lastAssistant.sources.length > 0) {
                    return <SourcesPanel sources={lastAssistant.sources} />
                  }
                  return null
                })()}
                {/* ── Inline editing UI ── */}
                {editingMessageId && (
                  <div className="mx-auto max-w-3xl px-4 py-3">
                    <div className="rounded-xl border border-primary/30 bg-card p-3 shadow-sm">
                      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <Pencil className="size-3" />
                        <span>Editing message</span>
                      </div>
                      <textarea
                        ref={editInputRef}
                        value={editingContent}
                        onChange={(e) => setEditingContent(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSaveEdit() } }}
                        className="w-full resize-none rounded-lg border border-border/50 bg-background p-2 text-sm text-foreground outline-none focus:border-primary/50"
                        rows={3}
                      />
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <Button variant="ghost" size="xs" onClick={handleCancelEdit}>Cancel</Button>
                        <Button variant="default" size="xs" onClick={handleSaveEdit}>Save</Button>
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} className="h-4" />
              </>
            )}
          </div>

          {showBanner && activeSessionId && (
            <AnimatePresence>
              {showBanner && (
                <motion.div
                  initial={{ opacity: 0, y: 16, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 16, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="sticky bottom-6 flex justify-center"
                >
                  <button
                    type="button"
                    onClick={jumpDown}
                    className={cn(
                      "glass flex items-center gap-1.5 rounded-full px-4 py-2 text-xs",
                      "text-muted-foreground shadow-lg transition-all",
                      "hover:text-foreground hover:shadow-xl hover:glow-border",
                      "active:scale-95",
                    )}
                  >
                    <ArrowDownCircle className="size-4" />
                    New messages
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </main>

        {/* ── Slash Command Menu ────────────────────────────────────────── */}
        <SlashCommandMenu
          isOpen={showSlashMenu}
          searchText={slashSearch}
          onSelect={handleSlashSelect}
          inputRef={inputContainerRef as React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>}
        />

        {/* Floating message input — sits directly over scroll content so backdrop-filter sees messages */}
        <div ref={inputContainerRef} className="message-input-container pointer-events-none absolute bottom-0 left-0 right-0 z-10">
          {error && (
            <div className="pointer-events-auto px-4 pb-2">
              <div className="mx-auto max-w-3xl">
                <Alert variant="destructive" className="glass py-2.5 border-destructive/30 backdrop-blur-xl">
                  <AlertDescription className="flex items-center justify-between gap-3 text-sm">
                    <span>{error}</span>
                    <Button variant="ghost" size="xs" onClick={() => setError(null)}>
                      Dismiss
                    </Button>
                  </AlertDescription>
                </Alert>
              </div>
            </div>
          )}

          <MessageInput
            value={input}
            onChange={handleSlashInput}
            onSend={handleSend}
            loading={loading}
            isStreaming={isStreaming}
            onStop={handleStop}
            currentModel={currentModel}
            currentProvider={currentProvider}
            providers={providers}
            onModelChange={handleModelChange}
            modelChanging={modelChanging}
            modelLoading={modelLoading}
            modelsReady={!modelLoading && !!currentModel}
          />
        </div>
      </div>

      {sidebarArtifact && (
        <div className="flex w-[480px] flex-col border-l border-border/70 bg-background">
          <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <PanelRightClose className="size-4 text-muted-foreground" />
              Artifact sidebar
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarArtifact(null)}
              title="Close sidebar"
            >
              <X className="size-4" />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto">
            <ArtifactRenderer
              code={sidebarArtifact.code}
              language={sidebarArtifact.language}
            />
          </div>
        </div>

      )}

      {isAdmin && user && (
        <UserManagementDialog
          open={usersOpen}
          onOpenChange={setUsersOpen}
          currentUserId={user.user_id}
        />
      )}

      <AnimatePresence>
        {showUsagePanel && (
          <UsagePanel key={usagePanelDefaultTab} onClose={() => setShowUsagePanel(false)} />
        )}
      </AnimatePresence>
    </>
    )}
    </div>
  )
}
